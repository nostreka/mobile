export function landscapePalette(night: boolean) {
  return {
    night,
    paper: night ? "#101932" : "#f7f9ff",
    text: night ? "#f4f6ff" : "#131f39",
    muted: night ? "#b0bdd9" : "#516381",
    line: night ? "#ffffff23" : "#d9e1ef",
    rim: night ? "#ffffff32" : "#cbd6e9",
    accent: night ? "#a1c0ff" : "#245aea",
    question: night ? "#ffbf96" : "#a05213",
    surface: night ? "#24335b" : "#e4ecfc",
    selected: night ? "#364568" : "#ffffff",
    bubble: "#245aea",
    bubbleText: "#ffffff",
    bubbleMuted: "#dee6fc",
    quiet: night ? "#1c294a" : "#ffffff",
    success: night ? "#69d7ae" : "#087558",
    danger: night ? "#ffa59a" : "#b02a3f",
    review: night ? "#cdb8ff" : "#6a3fc0",
    decision: night ? "#ffa8c8" : "#ab2560",
    system: {
      background: night ? "#342d21" : "#fff8e9",
      border: night ? "#5f4c2b" : "#eedbb5",
      heading: night ? "#ffd487" : "#85510a",
    },
  };
}
