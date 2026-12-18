import Svg, { Circle, Defs, Ellipse, G, Path, RadialGradient, Stop } from "react-native-svg";
import type { TetContactPage } from "./tetClient";

// Tet R2, small variants from the Nostreka brand kit.
export function TetAvatar({ page, size = 28 }: { page: TetContactPage | null; size?: number }) {
  const asking = Boolean(page?.requests.length);
  const working = !asking && page?.running;
  return (
    <Svg width={size} height={size} viewBox="5 4 54 54">
      <Defs>
        <RadialGradient id="blue" cx="33%" cy="8%" r="92%">
          {["#6ad9ff", "#38bffa", "#168ff3", "#0c61df", "#1941b7", "#162b7d"].map(
            (color, index) => (
              <Stop key={color} offset={index / 5} stopColor={color} />
            ),
          )}
        </RadialGradient>
      </Defs>
      <G transform={asking ? "rotate(-8 32 31)" : undefined}>
        <Path
          d="M24.9 12.25C29.25 8 34.75 8 39.1 12.25L51.15 24.3C55.05 28.2 55.35 33.65 51.05 38.05L40.4 48.7C35.4 53.7 28.6 53.7 23.6 48.7L12.95 38.05C8.65 33.65 8.95 28.2 12.85 24.3Z"
          fill="url(#blue)"
        />
        <Ellipse cx="24.32" cy="28.65" rx="6.5" ry={working ? 6.75 : 7.25} fill="#fff" />
        <Ellipse
          cx="39.68"
          cy={asking ? 27.9 : 28.65}
          rx="6.5"
          ry={asking ? 7.65 : working ? 6.75 : 7.25}
          fill="#fff"
        />
        <Circle
          cx={asking ? 24.9 : working ? 23.6 : 24.48}
          cy={asking ? 27.4 : working ? 30.25 : 29}
          r="4.15"
          fill="#0b1c3c"
        />
        <Circle
          cx={asking ? 39.94 : working ? 38.64 : 39.52}
          cy={asking ? 26.65 : working ? 30.25 : 29}
          r="4.15"
          fill="#0b1c3c"
        />
        <G transform="translate(32 40.5)">
          {asking ? (
            <Ellipse cx="0" cy=".1" rx="2.188" ry="3.198" fill="#051e44" />
          ) : (
            <Path
              d={working ? "M-2.35 0Q0 .74 2.35 0" : "M-3.35 -.74 C-1.6 1.55 1.6 1.55 3.35 -.74"}
              stroke="#051e44"
              strokeWidth={working ? 2.4 : 2.54}
              strokeLinecap="round"
              strokeLinejoin="round"
              fill="none"
            />
          )}
        </G>
      </G>
    </Svg>
  );
}
