"use client";

import IconButton from "@mui/material/IconButton";
import Tooltip from "@mui/material/Tooltip";
import { useColorScheme } from "@mui/material/styles";
import { Moon, Sun } from "lucide-react";

/** Dark / light switch. The choice is remembered by MUI (localStorage) and applied before paint on the next load. */
export function ThemeToggle() {
  const { mode, systemMode, setMode } = useColorScheme();
  // `mode` is undefined until the client has read the stored choice: render a same-size placeholder to avoid a flash.
  const resolved = (mode === "system" ? systemMode : mode) ?? "dark";
  const next = resolved === "dark" ? "light" : "dark";
  return (
    <Tooltip title={`Switch to ${next} theme`}>
      <IconButton
        aria-label={`Switch to ${next} theme`}
        onClick={() => setMode(next)}
        size="small"
        sx={{ border: 1, borderColor: "divider", color: "primary.main", width: 36, height: 36 }}
      >
        {mode === undefined ? null : resolved === "dark" ? <Sun size={17} /> : <Moon size={17} />}
      </IconButton>
    </Tooltip>
  );
}
