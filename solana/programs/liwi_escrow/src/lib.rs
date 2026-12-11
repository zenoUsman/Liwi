use anchor_lang::prelude::*;
use anchor_lang::system_program;
use anchor_spl::token_interface::{self, Mint, TokenAccount, TokenInterface, TransferChecked};

declare_id!("6MErnwPaJahQjcg1zrkcTPQF8SetfyxwfAzR6usjkyaH");

/// Small SOL reserve buffer (0.002 SOL) transferred into each newly created GoalJar
/// and SplitPay escrow PDA so rent-exemption and payouts/cashbacks always run smoothly.
const ESCROW_FEE_BUFFER_LAMPORTS: u64 = 2_000_000;

#[program]
pub mod liwi_escrow {
    use super::*;

    /// Create an on-chain GoalJar escrow vault PDA with a target and expiration timestamp.
    pub fn create_goal_jar(
        ctx: Context<CreateGoalJar>,
        jar_seed: String,
        target_lamports: u64,
        expires_at: i64,
    ) -> Result<()> {
        require!(jar_seed.len() <= 32, LiwiError::SeedTooLong);
        require!(target_lamports > 0, LiwiError::InvalidAmount);
        let now = Clock::get()?.unix_timestamp;
        require!(expires_at > now, LiwiError::InvalidExpiration);

        let jar = &mut ctx.accounts.goal_jar;
        jar.owner = ctx.accounts.owner.key();
        jar.jar_seed = jar_seed;
        jar.target_lamports = target_lamports;
        jar.collected_lamports = 0;
        jar.expires_at = expires_at;
        jar.completed = false;
        jar.withdrawn = false;
        jar.bump = ctx.bumps.goal_jar;

        // Fund escrow PDA with small SOL reserve buffer
        let cpi_ctx = CpiContext::new(
            ctx.accounts.system_program.key(),
            system_program::Transfer {
                from: ctx.accounts.owner.to_account_info(),
                to: jar.to_account_info(),
            },
        );
        system_program::transfer(cpi_ctx, ESCROW_FEE_BUFFER_LAMPORTS)?;
        Ok(())
    }

    /// Deposit SOL into a GoalJar escrow PDA. Rejects deposits after expiration or withdrawal.
    pub fn deposit_goal_jar(ctx: Context<DepositGoalJar>, amount_lamports: u64) -> Result<()> {
        require!(amount_lamports > 0, LiwiError::InvalidAmount);
        let jar = &mut ctx.accounts.goal_jar;
        require!(!jar.withdrawn, LiwiError::AlreadyClosed);

        let now = Clock::get()?.unix_timestamp;
        require!(now <= jar.expires_at, LiwiError::CampaignExpired);

        let new_collected = jar
            .collected_lamports
            .checked_add(amount_lamports)
            .ok_or(LiwiError::MathOverflow)?;
        require!(
            new_collected <= jar.target_lamports,
            LiwiError::ExceedsTargetAmount
        );

        let cpi_ctx = CpiContext::new(
            ctx.accounts.system_program.key(),
            system_program::Transfer {
                from: ctx.accounts.depositor.to_account_info(),
                to: jar.to_account_info(),
            },
        );
        system_program::transfer(cpi_ctx, amount_lamports)?;

        jar.collected_lamports = new_collected;

        if jar.collected_lamports >= jar.target_lamports {
            jar.completed = true;
        }
        Ok(())
    }

    /// Owner withdraws their GoalJar balance (when goal reached OR on expiration cashback).
    pub fn withdraw_goal_jar(ctx: Context<WithdrawGoalJar>) -> Result<()> {
        let jar = &mut ctx.accounts.goal_jar;
        require!(!jar.withdrawn, LiwiError::AlreadyClosed);
        require!(jar.collected_lamports > 0, LiwiError::NothingToWithdraw);

        let now = Clock::get()?.unix_timestamp;
        let reached_95_pct = (jar.collected_lamports as u128)
            .checked_mul(100)
            .ok_or(LiwiError::MathOverflow)?
            >= (jar.target_lamports as u128)
                .checked_mul(95)
                .ok_or(LiwiError::MathOverflow)?;
        require!(
            jar.completed || reached_95_pct || now > jar.expires_at,
            LiwiError::GoalNotReadyForWithdraw
        );

        let amount = jar.collected_lamports;
        jar.collected_lamports = 0;
        jar.withdrawn = true;

        jar.sub_lamports(amount)?;
        ctx.accounts.owner.add_lamports(amount)?;
        Ok(())
    }

    /// Create a SplitPay escrow campaign PDA. Funds stay locked until full,
    /// then automatically transfer to `payout_wallet`. If expired before full, payees claim cashback.
    pub fn create_split_campaign(
        ctx: Context<CreateSplitCampaign>,
        split_seed: String,
        total_lamports: u64,
        payout_wallet: Pubkey,
        expires_at: i64,
    ) -> Result<()> {
        require!(split_seed.len() <= 32, LiwiError::SeedTooLong);
        require!(total_lamports > 0, LiwiError::InvalidAmount);
        let now = Clock::get()?.unix_timestamp;
        require!(expires_at > now, LiwiError::InvalidExpiration);

        let campaign = &mut ctx.accounts.campaign;
        campaign.creator = ctx.accounts.creator.key();
        campaign.payout_wallet = payout_wallet;
        campaign.split_seed = split_seed;
        campaign.total_lamports = total_lamports;
        campaign.collected_lamports = 0;
        campaign.expires_at = expires_at;
        campaign.settled = false;
        campaign.bump = ctx.bumps.campaign;

        // Fund escrow PDA with small SOL reserve buffer
        let cpi_ctx = CpiContext::new(
            ctx.accounts.system_program.key(),
            system_program::Transfer {
                from: ctx.accounts.creator.to_account_info(),
                to: campaign.to_account_info(),
            },
        );
        system_program::transfer(cpi_ctx, ESCROW_FEE_BUFFER_LAMPORTS)?;
        Ok(())
    }

    /// Payee contributes SOL into the SplitPay escrow PDA (uses plain `init` so no extra Cargo features are needed).
    /// Automatically pays out the full escrow to `payout_wallet` once `collected_lamports >= total_lamports`.
    pub fn contribute_split(
        ctx: Context<ContributeSplit>,
        contrib_seed: String,
        amount_lamports: u64,
    ) -> Result<()> {
        require!(contrib_seed.len() <= 32, LiwiError::SeedTooLong);
        require!(amount_lamports > 0, LiwiError::InvalidAmount);

        let campaign = &mut ctx.accounts.campaign;
        require!(!campaign.settled, LiwiError::AlreadySettled);

        let now = Clock::get()?.unix_timestamp;
        require!(now <= campaign.expires_at, LiwiError::CampaignExpired);

        let new_collected = campaign
            .collected_lamports
            .checked_add(amount_lamports)
            .ok_or(LiwiError::MathOverflow)?;
        require!(
            new_collected <= campaign.total_lamports,
            LiwiError::ExceedsTargetAmount
        );

        let cpi_ctx = CpiContext::new(
            ctx.accounts.system_program.key(),
            system_program::Transfer {
                from: ctx.accounts.contributor.to_account_info(),
                to: campaign.to_account_info(),
            },
        );
        system_program::transfer(cpi_ctx, amount_lamports)?;

        let contrib = &mut ctx.accounts.contribution;
        contrib.campaign = campaign.key();
        contrib.contributor = ctx.accounts.contributor.key();
        contrib.contrib_seed = contrib_seed;
        contrib.amount_lamports = amount_lamports;
        contrib.refunded = false;
        contrib.bump = ctx.bumps.contribution;

        campaign.collected_lamports = new_collected;

        // AUTO-PAYOUT: once full, immediately release all collected SOL to payout_wallet
        if campaign.collected_lamports >= campaign.total_lamports {
            let payout = campaign.collected_lamports;
            campaign.settled = true;

            campaign.sub_lamports(payout)?;
            ctx.accounts.payout_wallet.add_lamports(payout)?;
        }

        Ok(())
    }

    /// Cashback / refund for a payee if the SplitPay campaign expired before reaching its full total.
    pub fn claim_split_cashback(ctx: Context<ClaimSplitCashback>) -> Result<()> {
        let campaign = &mut ctx.accounts.campaign;
        let contrib = &mut ctx.accounts.contribution;

        require!(!campaign.settled, LiwiError::AlreadySettled);
        let now = Clock::get()?.unix_timestamp;
        require!(now > campaign.expires_at, LiwiError::NotExpiredYet);
        require!(!contrib.refunded, LiwiError::AlreadyRefunded);
        require!(contrib.amount_lamports > 0, LiwiError::NothingToWithdraw);

        let refund_amount = contrib.amount_lamports;
        contrib.refunded = true;
        campaign.collected_lamports = campaign.collected_lamports.saturating_sub(refund_amount);

        campaign.sub_lamports(refund_amount)?;
        ctx.accounts.contributor.add_lamports(refund_amount)?;

        Ok(())
    }

    /// Dedicated creator payout withdrawal (creates NO extra PDA).
    /// Allows the creator to release collected funds to `payout_wallet` once at least 95%
    /// of `total_lamports` has been collected (protects against SOL/USD price drift while
    /// preventing premature withdrawal before the campaign is funded).
    pub fn withdraw_split_payout(ctx: Context<WithdrawSplitPayout>) -> Result<()> {
        let campaign = &mut ctx.accounts.campaign;
        require!(!campaign.settled, LiwiError::AlreadySettled);
        require!(campaign.collected_lamports > 0, LiwiError::NothingToWithdraw);

        let collected = campaign.collected_lamports as u128;
        let threshold = (campaign.total_lamports as u128)
            .checked_mul(95)
            .ok_or(LiwiError::MathOverflow)?;
        require!(
            collected
                .checked_mul(100)
                .ok_or(LiwiError::MathOverflow)?
                >= threshold,
            LiwiError::SplitNotReadyForPayout
        );

        let payout = campaign.collected_lamports;
        campaign.settled = true;

        campaign.sub_lamports(payout)?;
        ctx.accounts.payout_wallet.add_lamports(payout)?;
        Ok(())
    }

    // =========================================================================
    // SPL TOKEN & TOKEN-2022 ESCROW INSTRUCTIONS (via token_interface)
    // =========================================================================

    /// Create an SPL / Token-2022 GoalJar escrow vault PDA + token vault account.
    pub fn create_token_goal_jar(
        ctx: Context<CreateTokenGoalJar>,
        jar_seed: String,
        target_amount: u64,
        expires_at: i64,
    ) -> Result<()> {
        require!(jar_seed.len() <= 32, LiwiError::SeedTooLong);
        require!(target_amount > 0, LiwiError::InvalidAmount);
        let now = Clock::get()?.unix_timestamp;
        require!(expires_at > now, LiwiError::InvalidExpiration);

        let jar = &mut ctx.accounts.goal_jar;
        jar.owner = ctx.accounts.owner.key();
        jar.mint = ctx.accounts.mint.key();
        jar.jar_seed = jar_seed;
        jar.target_amount = target_amount;
        jar.collected_amount = 0;
        jar.expires_at = expires_at;
        jar.completed = false;
        jar.withdrawn = false;
        jar.bump = ctx.bumps.goal_jar;

        let cpi_ctx = CpiContext::new(
            ctx.accounts.system_program.key(),
            system_program::Transfer {
                from: ctx.accounts.owner.to_account_info(),
                to: jar.to_account_info(),
            },
        );
        system_program::transfer(cpi_ctx, ESCROW_FEE_BUFFER_LAMPORTS)?;
        Ok(())
    }

    /// Deposit SPL or Token-2022 tokens into a GoalJar escrow vault.
    /// Rejects any deposit that would exceed `target_amount`.
    pub fn deposit_token_goal_jar(
        ctx: Context<DepositTokenGoalJar>,
        amount: u64,
    ) -> Result<()> {
        require!(amount > 0, LiwiError::InvalidAmount);
        let jar = &mut ctx.accounts.goal_jar;
        require!(!jar.withdrawn, LiwiError::AlreadyClosed);

        let now = Clock::get()?.unix_timestamp;
        require!(now <= jar.expires_at, LiwiError::CampaignExpired);

        let new_collected = jar
            .collected_amount
            .checked_add(amount)
            .ok_or(LiwiError::MathOverflow)?;
        require!(
            new_collected <= jar.target_amount,
            LiwiError::ExceedsTargetAmount
        );

        let cpi_ctx = CpiContext::new(
            ctx.accounts.token_program.key(),
            TransferChecked {
                from: ctx.accounts.depositor_token_account.to_account_info(),
                mint: ctx.accounts.mint.to_account_info(),
                to: ctx.accounts.vault_token_account.to_account_info(),
                authority: ctx.accounts.depositor.to_account_info(),
            },
        );
        token_interface::transfer_checked(cpi_ctx, amount, ctx.accounts.mint.decimals)?;

        jar.collected_amount = new_collected;
        if jar.collected_amount >= jar.target_amount {
            jar.completed = true;
        }
        Ok(())
    }

    /// Owner withdraws SPL / Token-2022 GoalJar balance when goal is reached or expired.
    pub fn withdraw_token_goal_jar(ctx: Context<WithdrawTokenGoalJar>) -> Result<()> {
        let jar = &mut ctx.accounts.goal_jar;
        require!(!jar.withdrawn, LiwiError::AlreadyClosed);
        require!(jar.collected_amount > 0, LiwiError::NothingToWithdraw);

        let now = Clock::get()?.unix_timestamp;
        let reached_95_pct = (jar.collected_amount as u128)
            .checked_mul(100)
            .ok_or(LiwiError::MathOverflow)?
            >= (jar.target_amount as u128)
                .checked_mul(95)
                .ok_or(LiwiError::MathOverflow)?;
        require!(
            jar.completed || reached_95_pct || now > jar.expires_at,
            LiwiError::GoalNotReadyForWithdraw
        );

        let amount = jar.collected_amount;
        let owner_key = jar.owner;
        let seed_bytes = jar.jar_seed.as_bytes().to_vec();
        let bump = jar.bump;

        jar.collected_amount = 0;
        jar.withdrawn = true;

        let signer_seeds: &[&[&[u8]]] = &[&[b"token_jar", owner_key.as_ref(), &seed_bytes, &[bump]]];
        let cpi_ctx = CpiContext::new_with_signer(
            ctx.accounts.token_program.key(),
            TransferChecked {
                from: ctx.accounts.vault_token_account.to_account_info(),
                mint: ctx.accounts.mint.to_account_info(),
                to: ctx.accounts.owner_token_account.to_account_info(),
                authority: ctx.accounts.goal_jar.to_account_info(),
            },
            signer_seeds,
        );
        token_interface::transfer_checked(cpi_ctx, amount, ctx.accounts.mint.decimals)?;
        Ok(())
    }

    /// Create an SPL / Token-2022 SplitPay escrow campaign PDA + token vault.
    pub fn create_token_split_campaign(
        ctx: Context<CreateTokenSplitCampaign>,
        split_seed: String,
        total_amount: u64,
        payout_wallet: Pubkey,
        expires_at: i64,
    ) -> Result<()> {
        require!(split_seed.len() <= 32, LiwiError::SeedTooLong);
        require!(total_amount > 0, LiwiError::InvalidAmount);
        let now = Clock::get()?.unix_timestamp;
        require!(expires_at > now, LiwiError::InvalidExpiration);

        let campaign = &mut ctx.accounts.campaign;
        campaign.creator = ctx.accounts.creator.key();
        campaign.payout_wallet = payout_wallet;
        campaign.mint = ctx.accounts.mint.key();
        campaign.split_seed = split_seed;
        campaign.total_amount = total_amount;
        campaign.collected_amount = 0;
        campaign.expires_at = expires_at;
        campaign.settled = false;
        campaign.bump = ctx.bumps.campaign;

        let cpi_ctx = CpiContext::new(
            ctx.accounts.system_program.key(),
            system_program::Transfer {
                from: ctx.accounts.creator.to_account_info(),
                to: campaign.to_account_info(),
            },
        );
        system_program::transfer(cpi_ctx, ESCROW_FEE_BUFFER_LAMPORTS)?;
        Ok(())
    }

    /// Contribute SPL / Token-2022 tokens into a SplitPay escrow campaign.
    /// Rejects overpayment beyond `total_amount` and auto-releases when full.
    pub fn contribute_token_split(
        ctx: Context<ContributeTokenSplit>,
        contrib_seed: String,
        amount: u64,
    ) -> Result<()> {
        require!(contrib_seed.len() <= 32, LiwiError::SeedTooLong);
        require!(amount > 0, LiwiError::InvalidAmount);

        let campaign = &mut ctx.accounts.campaign;
        require!(!campaign.settled, LiwiError::AlreadySettled);
        let now = Clock::get()?.unix_timestamp;
        require!(now <= campaign.expires_at, LiwiError::CampaignExpired);

        let new_collected = campaign
            .collected_amount
            .checked_add(amount)
            .ok_or(LiwiError::MathOverflow)?;
        require!(
            new_collected <= campaign.total_amount,
            LiwiError::ExceedsTargetAmount
        );

        let transfer_in = CpiContext::new(
            ctx.accounts.token_program.key(),
            TransferChecked {
                from: ctx.accounts.contributor_token_account.to_account_info(),
                mint: ctx.accounts.mint.to_account_info(),
                to: ctx.accounts.vault_token_account.to_account_info(),
                authority: ctx.accounts.contributor.to_account_info(),
            },
        );
        token_interface::transfer_checked(transfer_in, amount, ctx.accounts.mint.decimals)?;

        let contrib = &mut ctx.accounts.contribution;
        contrib.campaign = campaign.key();
        contrib.contributor = ctx.accounts.contributor.key();
        contrib.contrib_seed = contrib_seed;
        contrib.amount = amount;
        contrib.refunded = false;
        contrib.bump = ctx.bumps.contribution;

        campaign.collected_amount = new_collected;

        // AUTO-PAYOUT: once full, immediately release all collected tokens to payout_token_account
        if campaign.collected_amount >= campaign.total_amount {
            let payout = campaign.collected_amount;
            let creator_key = campaign.creator;
            let seed_bytes = campaign.split_seed.as_bytes().to_vec();
            let bump = campaign.bump;
            campaign.settled = true;

            let signer_seeds: &[&[&[u8]]] =
                &[&[b"token_split", creator_key.as_ref(), &seed_bytes, &[bump]]];
            let transfer_out = CpiContext::new_with_signer(
                ctx.accounts.token_program.key(),
                TransferChecked {
                    from: ctx.accounts.vault_token_account.to_account_info(),
                    mint: ctx.accounts.mint.to_account_info(),
                    to: ctx.accounts.payout_token_account.to_account_info(),
                    authority: ctx.accounts.campaign.to_account_info(),
                },
                signer_seeds,
            );
            token_interface::transfer_checked(transfer_out, payout, ctx.accounts.mint.decimals)?;
        }
        Ok(())
    }

    /// Dedicated creator payout withdrawal for SPL / Token-2022 SplitPay (>= 95% collected, no extra PDA).
    pub fn withdraw_token_split_payout(ctx: Context<WithdrawTokenSplitPayout>) -> Result<()> {
        let campaign = &mut ctx.accounts.campaign;
        require!(!campaign.settled, LiwiError::AlreadySettled);
        require!(campaign.collected_amount > 0, LiwiError::NothingToWithdraw);

        let collected = campaign.collected_amount as u128;
        let threshold = (campaign.total_amount as u128)
            .checked_mul(95)
            .ok_or(LiwiError::MathOverflow)?;
        require!(
            collected
                .checked_mul(100)
                .ok_or(LiwiError::MathOverflow)?
                >= threshold,
            LiwiError::SplitNotReadyForPayout
        );

        let payout = campaign.collected_amount;
        let creator_key = campaign.creator;
        let seed_bytes = campaign.split_seed.as_bytes().to_vec();
        let bump = campaign.bump;
        campaign.settled = true;

        let signer_seeds: &[&[&[u8]]] =
            &[&[b"token_split", creator_key.as_ref(), &seed_bytes, &[bump]]];
        let cpi_ctx = CpiContext::new_with_signer(
            ctx.accounts.token_program.key(),
            TransferChecked {
                from: ctx.accounts.vault_token_account.to_account_info(),
                mint: ctx.accounts.mint.to_account_info(),
                to: ctx.accounts.payout_token_account.to_account_info(),
                authority: ctx.accounts.campaign.to_account_info(),
            },
            signer_seeds,
        );
        token_interface::transfer_checked(cpi_ctx, payout, ctx.accounts.mint.decimals)?;
        Ok(())
    }

    /// Sender-only cashback refund for SPL / Token-2022 SplitPay if expired before full.
    pub fn claim_token_split_cashback(ctx: Context<ClaimTokenSplitCashback>) -> Result<()> {
        let campaign = &mut ctx.accounts.campaign;
        let contrib = &mut ctx.accounts.contribution;

        require!(!campaign.settled, LiwiError::AlreadySettled);
        let now = Clock::get()?.unix_timestamp;
        require!(now > campaign.expires_at, LiwiError::NotExpiredYet);
        require!(!contrib.refunded, LiwiError::AlreadyRefunded);
        require!(contrib.amount > 0, LiwiError::NothingToWithdraw);

        let refund_amount = contrib.amount;
        let creator_key = campaign.creator;
        let seed_bytes = campaign.split_seed.as_bytes().to_vec();
        let bump = campaign.bump;

        contrib.refunded = true;
        campaign.collected_amount = campaign.collected_amount.saturating_sub(refund_amount);

        let signer_seeds: &[&[&[u8]]] =
            &[&[b"token_split", creator_key.as_ref(), &seed_bytes, &[bump]]];
        let cpi_ctx = CpiContext::new_with_signer(
            ctx.accounts.token_program.key(),
            TransferChecked {
                from: ctx.accounts.vault_token_account.to_account_info(),
                mint: ctx.accounts.mint.to_account_info(),
                to: ctx.accounts.contributor_token_account.to_account_info(),
                authority: ctx.accounts.campaign.to_account_info(),
            },
            signer_seeds,
        );
        token_interface::transfer_checked(cpi_ctx, refund_amount, ctx.accounts.mint.decimals)?;
        Ok(())
    }

    // =========================================================================
    // ON-CHAIN READ / VIEW FUNCTIONS (simulateTransaction — zero gas)
    // =========================================================================

    /// Read live GoalJar SOL escrow state directly from the contract.
    pub fn read_goal_jar(ctx: Context<ReadGoalJar>) -> Result<GoalJarStateView> {
        let jar = &ctx.accounts.goal_jar;
        let now = Clock::get()?.unix_timestamp;
        let is_expired = now > jar.expires_at;
        let reached_95_pct = (jar.collected_lamports as u128)
            .saturating_mul(100)
            >= (jar.target_lamports as u128).saturating_mul(95);
        let remaining_lamports = if jar.withdrawn {
            0
        } else {
            jar.target_lamports.saturating_sub(jar.collected_lamports)
        };

        Ok(GoalJarStateView {
            owner: jar.owner,
            target_lamports: jar.target_lamports,
            collected_lamports: jar.collected_lamports,
            remaining_lamports,
            expires_at: jar.expires_at,
            completed: jar.completed,
            withdrawn: jar.withdrawn,
            is_expired,
            can_withdraw: !jar.withdrawn
                && jar.collected_lamports > 0
                && (jar.completed || reached_95_pct || is_expired),
        })
    }

    /// Read live SplitPay SOL campaign escrow state directly from the contract.
    pub fn read_split_campaign(ctx: Context<ReadSplitCampaign>) -> Result<SplitCampaignStateView> {
        let campaign = &ctx.accounts.campaign;
        let now = Clock::get()?.unix_timestamp;
        let is_expired = now > campaign.expires_at;
        let reached_95_pct = (campaign.collected_lamports as u128)
            .saturating_mul(100)
            >= (campaign.total_lamports as u128).saturating_mul(95);
        let remaining_lamports = if campaign.settled {
            0
        } else {
            campaign
                .total_lamports
                .saturating_sub(campaign.collected_lamports)
        };

        Ok(SplitCampaignStateView {
            creator: campaign.creator,
            payout_wallet: campaign.payout_wallet,
            total_lamports: campaign.total_lamports,
            collected_lamports: campaign.collected_lamports,
            remaining_lamports,
            expires_at: campaign.expires_at,
            settled: campaign.settled,
            is_expired,
            can_withdraw_payout: !campaign.settled
                && campaign.collected_lamports > 0
                && reached_95_pct,
        })
    }

    /// Read live SPL / Token-2022 GoalJar escrow state directly from the contract.
    pub fn read_token_goal_jar(ctx: Context<ReadTokenGoalJar>) -> Result<TokenGoalJarStateView> {
        let jar = &ctx.accounts.goal_jar;
        let now = Clock::get()?.unix_timestamp;
        let is_expired = now > jar.expires_at;
        let reached_95_pct = (jar.collected_amount as u128)
            .saturating_mul(100)
            >= (jar.target_amount as u128).saturating_mul(95);
        let remaining_amount = if jar.withdrawn {
            0
        } else {
            jar.target_amount.saturating_sub(jar.collected_amount)
        };

        Ok(TokenGoalJarStateView {
            owner: jar.owner,
            mint: jar.mint,
            target_amount: jar.target_amount,
            collected_amount: jar.collected_amount,
            remaining_amount,
            expires_at: jar.expires_at,
            completed: jar.completed,
            withdrawn: jar.withdrawn,
            is_expired,
            can_withdraw: !jar.withdrawn
                && jar.collected_amount > 0
                && (jar.completed || reached_95_pct || is_expired),
        })
    }

    /// Read live SPL / Token-2022 SplitPay campaign escrow state directly from the contract.
    pub fn read_token_split_campaign(
        ctx: Context<ReadTokenSplitCampaign>,
    ) -> Result<TokenSplitCampaignStateView> {
        let campaign = &ctx.accounts.campaign;
        let now = Clock::get()?.unix_timestamp;
        let is_expired = now > campaign.expires_at;
        let reached_95_pct = (campaign.collected_amount as u128)
            .saturating_mul(100)
            >= (campaign.total_amount as u128).saturating_mul(95);
        let remaining_amount = if campaign.settled {
            0
        } else {
            campaign
                .total_amount
                .saturating_sub(campaign.collected_amount)
        };

        Ok(TokenSplitCampaignStateView {
            creator: campaign.creator,
            payout_wallet: campaign.payout_wallet,
            mint: campaign.mint,
            total_amount: campaign.total_amount,
            collected_amount: campaign.collected_amount,
            remaining_amount,
            expires_at: campaign.expires_at,
            settled: campaign.settled,
            is_expired,
            can_withdraw_payout: !campaign.settled
                && campaign.collected_amount > 0
                && reached_95_pct,
        })
    }
}

#[derive(Accounts)]
#[instruction(jar_seed: String)]
pub struct CreateGoalJar<'info> {
    #[account(
        init,
        payer = owner,
        space = 8 + GoalJarVault::INIT_SPACE,
        seeds = [b"goal_jar", owner.key().as_ref(), jar_seed.as_bytes()],
        bump
    )]
    pub goal_jar: Account<'info, GoalJarVault>,
    #[account(mut)]
    pub owner: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct DepositGoalJar<'info> {
    #[account(mut)]
    pub goal_jar: Account<'info, GoalJarVault>,
    #[account(mut)]
    pub depositor: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct WithdrawGoalJar<'info> {
    #[account(
        mut,
        has_one = owner,
        seeds = [b"goal_jar", owner.key().as_ref(), goal_jar.jar_seed.as_bytes()],
        bump = goal_jar.bump
    )]
    pub goal_jar: Account<'info, GoalJarVault>,
    #[account(mut)]
    pub owner: Signer<'info>,
}

#[derive(Accounts)]
#[instruction(split_seed: String)]
pub struct CreateSplitCampaign<'info> {
    #[account(
        init,
        payer = creator,
        space = 8 + SplitCampaign::INIT_SPACE,
        seeds = [b"split_campaign", creator.key().as_ref(), split_seed.as_bytes()],
        bump
    )]
    pub campaign: Account<'info, SplitCampaign>,
    #[account(mut)]
    pub creator: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(contrib_seed: String)]
pub struct ContributeSplit<'info> {
    #[account(
        mut,
        has_one = payout_wallet,
        seeds = [b"split_campaign", campaign.creator.as_ref(), campaign.split_seed.as_bytes()],
        bump = campaign.bump
    )]
    pub campaign: Account<'info, SplitCampaign>,
    #[account(
        init,
        payer = contributor,
        space = 8 + SplitContribution::INIT_SPACE,
        seeds = [
            b"split_contrib",
            campaign.key().as_ref(),
            contributor.key().as_ref(),
            contrib_seed.as_bytes()
        ],
        bump
    )]
    pub contribution: Account<'info, SplitContribution>,
    /// CHECK: Verified via `has_one = payout_wallet` on `campaign`.
    #[account(mut)]
    pub payout_wallet: UncheckedAccount<'info>,
    #[account(mut)]
    pub contributor: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct ClaimSplitCashback<'info> {
    #[account(
        mut,
        seeds = [b"split_campaign", campaign.creator.as_ref(), campaign.split_seed.as_bytes()],
        bump = campaign.bump
    )]
    pub campaign: Account<'info, SplitCampaign>,
    #[account(
        mut,
        has_one = campaign,
        has_one = contributor,
        seeds = [
            b"split_contrib",
            campaign.key().as_ref(),
            contributor.key().as_ref(),
            contribution.contrib_seed.as_bytes()
        ],
        bump = contribution.bump
    )]
    pub contribution: Account<'info, SplitContribution>,
    #[account(mut)]
    pub contributor: Signer<'info>,
}

#[derive(Accounts)]
pub struct WithdrawSplitPayout<'info> {
    #[account(
        mut,
        has_one = creator,
        has_one = payout_wallet,
        seeds = [b"split_campaign", campaign.creator.as_ref(), campaign.split_seed.as_bytes()],
        bump = campaign.bump
    )]
    pub campaign: Account<'info, SplitCampaign>,
    /// CHECK: Verified via `has_one = payout_wallet` on `campaign`.
    #[account(mut)]
    pub payout_wallet: UncheckedAccount<'info>,
    #[account(mut)]
    pub creator: Signer<'info>,
}

// =========================================================================
// SPL TOKEN & TOKEN-2022 ACCOUNTS
// =========================================================================

#[derive(Accounts)]
#[instruction(jar_seed: String)]
pub struct CreateTokenGoalJar<'info> {
    #[account(
        init,
        payer = owner,
        space = 8 + GoalJarTokenVault::INIT_SPACE,
        seeds = [b"token_jar", owner.key().as_ref(), jar_seed.as_bytes()],
        bump
    )]
    pub goal_jar: Account<'info, GoalJarTokenVault>,
    pub mint: InterfaceAccount<'info, Mint>,
    #[account(
        init,
        payer = owner,
        token::mint = mint,
        token::authority = goal_jar,
        token::token_program = token_program,
        seeds = [b"token_jar_vault", goal_jar.key().as_ref()],
        bump
    )]
    pub vault_token_account: InterfaceAccount<'info, TokenAccount>,
    #[account(mut)]
    pub owner: Signer<'info>,
    pub token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct DepositTokenGoalJar<'info> {
    #[account(
        mut,
        has_one = mint,
        seeds = [b"token_jar", goal_jar.owner.as_ref(), goal_jar.jar_seed.as_bytes()],
        bump = goal_jar.bump
    )]
    pub goal_jar: Account<'info, GoalJarTokenVault>,
    pub mint: InterfaceAccount<'info, Mint>,
    #[account(
        mut,
        seeds = [b"token_jar_vault", goal_jar.key().as_ref()],
        bump
    )]
    pub vault_token_account: InterfaceAccount<'info, TokenAccount>,
    #[account(
        mut,
        token::mint = mint,
        token::authority = depositor,
        token::token_program = token_program
    )]
    pub depositor_token_account: InterfaceAccount<'info, TokenAccount>,
    #[account(mut)]
    pub depositor: Signer<'info>,
    pub token_program: Interface<'info, TokenInterface>,
}

#[derive(Accounts)]
pub struct WithdrawTokenGoalJar<'info> {
    #[account(
        mut,
        has_one = owner,
        has_one = mint,
        seeds = [b"token_jar", owner.key().as_ref(), goal_jar.jar_seed.as_bytes()],
        bump = goal_jar.bump
    )]
    pub goal_jar: Account<'info, GoalJarTokenVault>,
    pub mint: InterfaceAccount<'info, Mint>,
    #[account(
        mut,
        seeds = [b"token_jar_vault", goal_jar.key().as_ref()],
        bump
    )]
    pub vault_token_account: InterfaceAccount<'info, TokenAccount>,
    #[account(
        mut,
        token::mint = mint,
        token::authority = owner,
        token::token_program = token_program
    )]
    pub owner_token_account: InterfaceAccount<'info, TokenAccount>,
    #[account(mut)]
    pub owner: Signer<'info>,
    pub token_program: Interface<'info, TokenInterface>,
}

#[derive(Accounts)]
#[instruction(split_seed: String)]
pub struct CreateTokenSplitCampaign<'info> {
    #[account(
        init,
        payer = creator,
        space = 8 + SplitTokenCampaign::INIT_SPACE,
        seeds = [b"token_split", creator.key().as_ref(), split_seed.as_bytes()],
        bump
    )]
    pub campaign: Account<'info, SplitTokenCampaign>,
    pub mint: InterfaceAccount<'info, Mint>,
    #[account(
        init,
        payer = creator,
        token::mint = mint,
        token::authority = campaign,
        token::token_program = token_program,
        seeds = [b"token_split_vault", campaign.key().as_ref()],
        bump
    )]
    pub vault_token_account: InterfaceAccount<'info, TokenAccount>,
    #[account(mut)]
    pub creator: Signer<'info>,
    pub token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(contrib_seed: String)]
pub struct ContributeTokenSplit<'info> {
    #[account(
        mut,
        has_one = mint,
        seeds = [b"token_split", campaign.creator.as_ref(), campaign.split_seed.as_bytes()],
        bump = campaign.bump
    )]
    pub campaign: Account<'info, SplitTokenCampaign>,
    pub mint: InterfaceAccount<'info, Mint>,
    #[account(
        mut,
        seeds = [b"token_split_vault", campaign.key().as_ref()],
        bump
    )]
    pub vault_token_account: InterfaceAccount<'info, TokenAccount>,
    #[account(
        init,
        payer = contributor,
        space = 8 + SplitTokenContribution::INIT_SPACE,
        seeds = [
            b"token_split_contrib",
            campaign.key().as_ref(),
            contributor.key().as_ref(),
            contrib_seed.as_bytes()
        ],
        bump
    )]
    pub contribution: Account<'info, SplitTokenContribution>,
    #[account(
        mut,
        token::mint = mint,
        token::authority = campaign.payout_wallet,
        token::token_program = token_program
    )]
    pub payout_token_account: InterfaceAccount<'info, TokenAccount>,
    #[account(
        mut,
        token::mint = mint,
        token::authority = contributor,
        token::token_program = token_program
    )]
    pub contributor_token_account: InterfaceAccount<'info, TokenAccount>,
    #[account(mut)]
    pub contributor: Signer<'info>,
    pub token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct WithdrawTokenSplitPayout<'info> {
    #[account(
        mut,
        has_one = creator,
        has_one = mint,
        seeds = [b"token_split", campaign.creator.as_ref(), campaign.split_seed.as_bytes()],
        bump = campaign.bump
    )]
    pub campaign: Account<'info, SplitTokenCampaign>,
    pub mint: InterfaceAccount<'info, Mint>,
    #[account(
        mut,
        seeds = [b"token_split_vault", campaign.key().as_ref()],
        bump
    )]
    pub vault_token_account: InterfaceAccount<'info, TokenAccount>,
    #[account(
        mut,
        token::mint = mint,
        token::authority = campaign.payout_wallet,
        token::token_program = token_program
    )]
    pub payout_token_account: InterfaceAccount<'info, TokenAccount>,
    #[account(mut)]
    pub creator: Signer<'info>,
    pub token_program: Interface<'info, TokenInterface>,
}

#[derive(Accounts)]
pub struct ClaimTokenSplitCashback<'info> {
    #[account(
        mut,
        has_one = mint,
        seeds = [b"token_split", campaign.creator.as_ref(), campaign.split_seed.as_bytes()],
        bump = campaign.bump
    )]
    pub campaign: Account<'info, SplitTokenCampaign>,
    pub mint: InterfaceAccount<'info, Mint>,
    #[account(
        mut,
        seeds = [b"token_split_vault", campaign.key().as_ref()],
        bump
    )]
    pub vault_token_account: InterfaceAccount<'info, TokenAccount>,
    #[account(
        mut,
        has_one = campaign,
        has_one = contributor,
        seeds = [
            b"token_split_contrib",
            campaign.key().as_ref(),
            contributor.key().as_ref(),
            contribution.contrib_seed.as_bytes()
        ],
        bump = contribution.bump
    )]
    pub contribution: Account<'info, SplitTokenContribution>,
    #[account(
        mut,
        token::mint = mint,
        token::authority = contributor,
        token::token_program = token_program
    )]
    pub contributor_token_account: InterfaceAccount<'info, TokenAccount>,
    #[account(mut)]
    pub contributor: Signer<'info>,
    pub token_program: Interface<'info, TokenInterface>,
}

#[account]
#[derive(InitSpace)]
pub struct GoalJarTokenVault {
    pub owner: Pubkey,
    pub mint: Pubkey,
    #[max_len(32)]
    pub jar_seed: String,
    pub target_amount: u64,
    pub collected_amount: u64,
    pub expires_at: i64,
    pub completed: bool,
    pub withdrawn: bool,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct SplitTokenCampaign {
    pub creator: Pubkey,
    pub payout_wallet: Pubkey,
    pub mint: Pubkey,
    #[max_len(32)]
    pub split_seed: String,
    pub total_amount: u64,
    pub collected_amount: u64,
    pub expires_at: i64,
    pub settled: bool,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct SplitTokenContribution {
    pub campaign: Pubkey,
    pub contributor: Pubkey,
    #[max_len(32)]
    pub contrib_seed: String,
    pub amount: u64,
    pub refunded: bool,
    pub bump: u8,
}

#[derive(Accounts)]
pub struct ReadGoalJar<'info> {
    pub goal_jar: Account<'info, GoalJarVault>,
}

#[derive(Accounts)]
pub struct ReadSplitCampaign<'info> {
    pub campaign: Account<'info, SplitCampaign>,
}

#[derive(Accounts)]
pub struct ReadTokenGoalJar<'info> {
    pub goal_jar: Account<'info, GoalJarTokenVault>,
}

#[derive(Accounts)]
pub struct ReadTokenSplitCampaign<'info> {
    pub campaign: Account<'info, SplitTokenCampaign>,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct GoalJarStateView {
    pub owner: Pubkey,
    pub target_lamports: u64,
    pub collected_lamports: u64,
    pub remaining_lamports: u64,
    pub expires_at: i64,
    pub completed: bool,
    pub withdrawn: bool,
    pub is_expired: bool,
    pub can_withdraw: bool,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct SplitCampaignStateView {
    pub creator: Pubkey,
    pub payout_wallet: Pubkey,
    pub total_lamports: u64,
    pub collected_lamports: u64,
    pub remaining_lamports: u64,
    pub expires_at: i64,
    pub settled: bool,
    pub is_expired: bool,
    pub can_withdraw_payout: bool,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct TokenGoalJarStateView {
    pub owner: Pubkey,
    pub mint: Pubkey,
    pub target_amount: u64,
    pub collected_amount: u64,
    pub remaining_amount: u64,
    pub expires_at: i64,
    pub completed: bool,
    pub withdrawn: bool,
    pub is_expired: bool,
    pub can_withdraw: bool,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct TokenSplitCampaignStateView {
    pub creator: Pubkey,
    pub payout_wallet: Pubkey,
    pub mint: Pubkey,
    pub total_amount: u64,
    pub collected_amount: u64,
    pub remaining_amount: u64,
    pub expires_at: i64,
    pub settled: bool,
    pub is_expired: bool,
    pub can_withdraw_payout: bool,
}

#[account]
#[derive(InitSpace)]
pub struct GoalJarVault {
    pub owner: Pubkey,
    #[max_len(32)]
    pub jar_seed: String,
    pub target_lamports: u64,
    pub collected_lamports: u64,
    pub expires_at: i64,
    pub completed: bool,
    pub withdrawn: bool,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct SplitCampaign {
    pub creator: Pubkey,
    pub payout_wallet: Pubkey,
    #[max_len(32)]
    pub split_seed: String,
    pub total_lamports: u64,
    pub collected_lamports: u64,
    pub expires_at: i64,
    pub settled: bool,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct SplitContribution {
    pub campaign: Pubkey,
    pub contributor: Pubkey,
    #[max_len(32)]
    pub contrib_seed: String,
    pub amount_lamports: u64,
    pub refunded: bool,
    pub bump: u8,
}

#[error_code]
pub enum LiwiError {
    #[msg("Seed must be 32 bytes or less.")]
    SeedTooLong,
    #[msg("Amount must be greater than zero.")]
    InvalidAmount,
    #[msg("Expiration must be in the future.")]
    InvalidExpiration,
    #[msg("Vault is already closed or withdrawn.")]
    AlreadyClosed,
    #[msg("Campaign has expired.")]
    CampaignExpired,
    #[msg("Nothing available to withdraw.")]
    NothingToWithdraw,
    #[msg("Goal is not completed or expired yet.")]
    GoalNotReadyForWithdraw,
    #[msg("SplitPay campaign is already settled.")]
    AlreadySettled,
    #[msg("Campaign has not expired yet; cashback unavailable.")]
    NotExpiredYet,
    #[msg("Contribution has already been refunded.")]
    AlreadyRefunded,
    #[msg("Campaign has not reached the 95% payout threshold yet.")]
    SplitNotReadyForPayout,
    #[msg("Deposit exceeds the remaining target amount.")]
    ExceedsTargetAmount,
    #[msg("Arithmetic overflow.")]
    MathOverflow,
}
