/**
 * Stand-ins for Home Assistant's frontend in browser tests: a minimal `ha-card` and the default
 * light and dark theme variables, so the cards render as on a dashboard.
 */

const LIGHT: Record<string, string> = {
  "--primary-background-color": "#fafafa",
  "--secondary-background-color": "#e5e5e5",
  "--card-background-color": "#ffffff",
  "--primary-text-color": "#212121",
  "--secondary-text-color": "#727272",
  "--text-primary-color": "#ffffff",
  "--divider-color": "rgba(0, 0, 0, 0.12)",
  "--primary-color": "#03a9f4",
  "--accent-color": "#ff9800",
  "--error-color": "#db4437",
  "--warning-color": "#ffa600",
};

const DARK: Record<string, string> = {
  ...LIGHT,
  "--primary-background-color": "#111111",
  "--secondary-background-color": "#282828",
  "--card-background-color": "#1c1c1c",
  "--primary-text-color": "#e1e1e1",
  "--secondary-text-color": "#9b9b9b",
  "--divider-color": "rgba(225, 225, 225, 0.12)",
};

const NAMED: Record<string, string> = {
  "--red-color": "#f44336",
  "--pink-color": "#e91e63",
  "--purple-color": "#926bc7",
  "--indigo-color": "#3f51b5",
  "--blue-color": "#2196f3",
  "--cyan-color": "#00bcd4",
  "--teal-color": "#009688",
  "--green-color": "#4caf50",
  "--lime-color": "#cddc39",
  "--amber-color": "#ffc107",
  "--orange-color": "#ff9800",
  "--deep-orange-color": "#ff6f22",
  "--brown-color": "#795548",
  "--grey-color": "#9e9e9e",
  "--state-climate-heat-color": "#ff6f22",
};

/** Apply Home Assistant's default theme variables to the page. */
export function applyTheme(theme: "light" | "dark"): void {
  const root = document.documentElement;
  for (const [name, value] of Object.entries({ ...(theme === "dark" ? DARK : LIGHT), ...NAMED })) {
    root.style.setProperty(name, value);
  }
  document.body.style.background = "var(--primary-background-color)";
  document.body.style.color = "var(--primary-text-color)";
  document.body.style.fontFamily = "Roboto, 'DejaVu Sans', Arial, sans-serif";
  document.body.style.fontSize = "14px";
  document.body.style.margin = "0";
}

class HaCardStub extends HTMLElement {
  #header: string | undefined;

  constructor() {
    super();
    const shadow = this.attachShadow({ mode: "open" });
    shadow.innerHTML = `<style>
      :host { display: block; background: var(--card-background-color); border-radius: 12px;
        border: 1px solid var(--divider-color); color: var(--primary-text-color); }
      .header { font-size: 24px; padding: 24px 16px 16px; }
      .header:empty { display: none; }
    </style><div class="header"></div><slot></slot>`;
  }

  set header(value: string | undefined) {
    this.#header = value;
    const header = this.shadowRoot?.querySelector(".header");
    if (header) {
      header.textContent = value ?? "";
    }
  }

  get header(): string | undefined {
    return this.#header;
  }
}

if (!customElements.get("ha-card")) {
  customElements.define("ha-card", HaCardStub);
}
