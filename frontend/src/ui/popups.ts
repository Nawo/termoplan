/**
 * Ways to keep the cards short: help behind a "?" button and rarely used tools in a dialog
 * (ADR 0008).
 */

import { css, html, nothing, type TemplateResult } from "lit";

const HELP_ID = "help";

/** A round "?" button; the card keeps whether the help is open. */
export function helpButton(open: boolean, label: string, toggle: () => void): TemplateResult {
  return html`<button
    class="help-btn"
    aria-expanded=${open ? "true" : "false"}
    aria-controls=${HELP_ID}
    aria-label=${label}
    title=${label}
    @click=${toggle}
  >
    ?
  </button>`;
}

/** The help text, shown under the row of its button while open. */
export function helpPanel(open: boolean, content: unknown): TemplateResult | typeof nothing {
  return open ? html`<div class="help" id=${HELP_ID} role="note">${content}</div>` : nothing;
}

/** Opens a native modal dialog of the card's shadow root. */
export function openDialog(root: ParentNode, selector: string): void {
  root.querySelector<HTMLDialogElement>(selector)?.showModal();
}

/**
 * Closes a dialog clicked on its backdrop. Its content fills the dialog box, so a click that
 * targets the dialog itself landed outside the content.
 */
export function closeOnBackdrop(event: MouseEvent): void {
  if (event.target === event.currentTarget) {
    (event.currentTarget as HTMLDialogElement).close();
  }
}

export const popupStyles = css`
  .help-btn {
    flex: none;
    width: 26px;
    height: 26px;
    padding: 0;
    border-radius: 50%;
    border: 1px solid var(--tp-line);
    background: var(--tp-surface);
    color: var(--tp-muted);
    font-weight: 600;
    font-size: 13px;
    line-height: 1;
    cursor: pointer;
  }
  .help-btn:hover,
  .help-btn[aria-expanded="true"] {
    color: var(--tp-ink);
    border-color: var(--tp-muted);
  }
  .help {
    display: grid;
    gap: 6px;
    padding: 10px 12px;
    border-radius: var(--tp-radius);
    background: var(--tp-surface-2);
    color: var(--tp-muted);
    font-size: 12.5px;
    max-width: 70ch;
  }
  .help p {
    margin: 0;
  }
  dialog.tp {
    width: min(440px, calc(100vw - 32px));
    max-height: calc(100vh - 48px);
    padding: 0;
    border: 0;
    border-radius: 16px;
    background: var(--tp-surface);
    color: var(--tp-ink);
    box-shadow: 0 12px 40px rgba(0, 0, 0, 0.3);
  }
  dialog.tp::backdrop {
    background: rgba(0, 0, 0, 0.45);
  }
  dialog.tp .dlg {
    display: grid;
    gap: 14px;
    padding: 18px;
  }
  dialog.tp h3 {
    margin: 0;
    font-size: 16px;
    font-weight: 500;
  }
  dialog.tp .actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 8px;
  }
`;
