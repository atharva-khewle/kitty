import { createTheme } from "@mui/material/styles";

/**
 * Kitty's black-and-gold theme. Dark is the default; light keeps the same identity with black as the primary
 * colour and a deeper gold for accents (plain gold on white is too faint to read). The colour scheme is a class on
 * <html> (`dark` / `light`), set before first paint by InitColorSchemeScript, and globals.css mirrors these values
 * as CSS tokens so Tailwind-styled parts follow the same switch.
 */
const GOLD = "#D4AF37";
const GOLD_LIGHT = "#E6C766";
const GOLD_DARK = "#A8862A";
const GOLD_INK = "#8F6F17"; // gold that passes contrast on ivory/white
const INK = "#0A0A0B";

export const theme = createTheme({
  cssVariables: { colorSchemeSelector: "class" },
  colorSchemes: {
    dark: {
      palette: {
        primary: { main: GOLD, light: GOLD_LIGHT, dark: GOLD_DARK, contrastText: INK },
        secondary: { main: "#F4EFE3", contrastText: INK },
        background: { default: INK, paper: "#121214" },
        text: { primary: "#F4EFE3", secondary: "#A39E93" },
        divider: "rgba(212, 175, 55, 0.16)",
        success: { main: "#5BC48A" },
        warning: { main: "#F0A030" },
        error: { main: "#E5675A" },
        info: { main: "#7FA7E8" },
      },
    },
    light: {
      palette: {
        primary: { main: INK, light: "#2A2A2E", dark: "#000000", contrastText: GOLD_LIGHT },
        secondary: { main: GOLD_INK, contrastText: "#FFFFFF" },
        background: { default: "#FAF7EF", paper: "#FFFFFF" },
        text: { primary: "#121212", secondary: "#6B655A" },
        divider: "#E7DFCC",
        success: { main: "#1E8A55" },
        warning: { main: "#B26A00" },
        error: { main: "#C0392B" },
        info: { main: "#2F6BC4" },
      },
    },
  },
  shape: { borderRadius: 12 },
  typography: {
    fontFamily: 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
    h1: { fontWeight: 700, letterSpacing: "-0.035em", lineHeight: 1.05 },
    h2: { fontWeight: 700, letterSpacing: "-0.03em" },
    h3: { fontWeight: 650, letterSpacing: "-0.02em" },
    h6: { fontWeight: 650, letterSpacing: "-0.01em" },
    button: { textTransform: "none", fontWeight: 600, letterSpacing: 0 },
    overline: { fontWeight: 600, letterSpacing: "0.12em" },
  },
  components: {
    MuiButton: {
      defaultProps: { disableElevation: true },
      styleOverrides: { root: { borderRadius: 10 }, sizeLarge: { padding: "10px 22px", fontSize: "1rem" } },
    },
    MuiPaper: { styleOverrides: { root: { backgroundImage: "none" } } },
    MuiCard: {
      defaultProps: { variant: "outlined" },
      styleOverrides: { root: { borderRadius: 16 } },
    },
    MuiChip: { styleOverrides: { root: { fontWeight: 600 } } },
    MuiTooltip: { defaultProps: { arrow: true } },
    MuiAppBar: { defaultProps: { elevation: 0, color: "transparent" } },
  },
});
