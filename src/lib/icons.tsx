"use client";

import React from "react";
import {
  Car,
  Coins,
  GraduationCap,
  Home,
  Laptop,
  Mountain,
  Plane,
  Smartphone,
  Sparkles,
  Target,
  Utensils,
  Zap,
} from "lucide-react";
import { SplitExpense } from "./types";

export interface JarIconOption {
  id: string;
  label: string;
  Icon: React.ComponentType<{ className?: string }>;
}

export const JAR_ICON_OPTIONS: JarIconOption[] = [
  { id: "laptop", label: "Tech", Icon: Laptop },
  { id: "coins", label: "Gold & Savings", Icon: Coins },
  { id: "mountain", label: "Adventure", Icon: Mountain },
  { id: "smartphone", label: "Phone", Icon: Smartphone },
  { id: "car", label: "Car", Icon: Car },
  { id: "home", label: "Home", Icon: Home },
  { id: "graduation", label: "Education", Icon: GraduationCap },
  { id: "plane", label: "Travel", Icon: Plane },
];

const LEGACY_EMOJI_TO_ID: Record<string, string> = {
  "💻": "laptop",
  "🪙": "coins",
  "🏔️": "mountain",
  "📱": "smartphone",
  "🚗": "car",
  "🏠": "home",
  "🎓": "graduation",
  "✈️": "plane",
  "🎯": "target",
};

export function JarIcon({ value, className = "w-5 h-5" }: { value: string; className?: string }) {
  const normalized = LEGACY_EMOJI_TO_ID[value] || value;
  const match = JAR_ICON_OPTIONS.find((opt) => opt.id === normalized);
  const IconComp = match?.Icon || Target;
  return <IconComp className={className} />;
}

export function ExpenseCategoryIcon({
  category,
  className = "w-4 h-4",
}: {
  category: SplitExpense["category"];
  className?: string;
}) {
  switch (category) {
    case "dinner":
      return <Utensils className={className} />;
    case "rent":
      return <Home className={className} />;
    case "trip":
      return <Plane className={className} />;
    case "subscription":
      return <Zap className={className} />;
    default:
      return <Sparkles className={className} />;
  }
}
