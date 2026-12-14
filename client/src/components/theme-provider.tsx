import { createContext, useContext, useLayoutEffect, useState } from "react";

type Theme = "dark" | "light" | "system";

type ThemeProviderProps = {
  children: React.ReactNode;
  defaultTheme?: Theme;
  storageKey?: string;
};

type ThemeProviderState = {
  theme: Theme;
  setTheme: (theme: Theme) => void;
};

const initialState: ThemeProviderState = {
  theme: "system",
  setTheme: () => null,
};

const ThemeProviderContext = createContext<ThemeProviderState>(initialState);

export function ThemeProvider({
  children,
  defaultTheme = "system",
  storageKey = "hotel-ui-theme",
  ...props
}: ThemeProviderProps) {
  const [theme, setTheme] = useState<Theme>(
    () => (localStorage.getItem(storageKey) as Theme) || defaultTheme
  );

  useLayoutEffect(() => {
    const root = window.document.documentElement;
    const resolvedTheme = theme === "system"
      ? (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")
      : theme;
    const otherTheme = resolvedTheme === "dark" ? "light" : "dark";
    if (root.classList.contains(resolvedTheme) && !root.classList.contains(otherTheme)) return;

    // A theme switch can otherwise animate colors/borders on every cell of a
    // large operational grid. Settle both palettes without transitions, then
    // restore ordinary interaction transitions after the new theme has painted.
    const pause = document.createElement("style");
    pause.dataset.themeTransitionPause = "true";
    pause.textContent = "*, *::before, *::after { transition: none !important; }";
    document.head.appendChild(pause);
    window.getComputedStyle(document.body).transitionProperty;
    root.classList.remove("light", "dark");
    root.classList.add(resolvedTheme);
    window.getComputedStyle(document.body).color;
    let frame = window.requestAnimationFrame(() => {
      frame = window.requestAnimationFrame(() => pause.remove());
    });
    return () => {
      window.cancelAnimationFrame(frame);
      pause.remove();
    };
  }, [theme]);

  const value = {
    theme,
    setTheme: (theme: Theme) => {
      localStorage.setItem(storageKey, theme);
      setTheme(theme);
    },
  };

  return (
    <ThemeProviderContext.Provider {...props} value={value}>
      {children}
    </ThemeProviderContext.Provider>
  );
}

export const useTheme = () => {
  const context = useContext(ThemeProviderContext);

  if (context === undefined)
    throw new Error("useTheme must be used within a ThemeProvider");

  return context;
};
