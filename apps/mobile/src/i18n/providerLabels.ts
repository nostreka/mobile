import { msg } from "gt-react-native";
import type { MessageResolver } from "./messages";

const effortNames = new Map([
  ["Minimal", msg("Minimal")],
  ["Low", msg("Low")],
  ["Medium", msg("Medium")],
  ["High", msg("High")],
  ["Very high", msg("Very high")],
  ["Extra high", msg("Extra high")],
  ["Extra High", msg("Extra high")],
  ["Max", msg("Maximum")],
  ["Maximum", msg("Maximum")],
]);

export function effortName(label: string, resolve: MessageResolver) {
  const name = effortNames.get(label);
  return name ? resolve(name) : label;
}

export function usageWindowName(label: string, resolve: MessageResolver) {
  if (label === "Session") return resolve(msg("Session"));
  if (label === "Monthly" || label === "Month") return resolve(msg("Monthly"));
  if (label === "Weekly" || label === "Week") return resolve(msg("Weekly"));
  return label;
}
