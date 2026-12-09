/**
 * Ways to keep the cards short: help and rarely used tools in dialogs (ADR 0008).
 */

import { css, html, type TemplateResult } from "lit";

/** A round "?" button; it opens the card's help dialog (`helpDialog`). */
export function helpButton(label: string, open: () => void): TemplateResult {
  return html`<button
    class="help-btn"
    aria-haspopup="dialog"
    aria-label=${label}
    title=${label}
    @click=${open}
  >
    ?
  </button>`;
}

/** The card's help: a modal dialog with the texts and a button to close it. */
export function helpDialog(title: string, close: string, content: unknown): TemplateResult {
  return html`<dialog class="tp help" aria-labelledby="help-title" @click=${closeOnBackdrop}>
    <div class="dlg">
      <h3 id="help-title">${title}</h3>
      <div class="help-text">${content}</div>
      <div class="actions">
        <button
          class="btn primary"
          @click=${(event: Event) => {
            (event.currentTarget as HTMLElement).closest("dialog")?.close();
          }}
        >
          ${close}
        </button>
      </div>
    </div>
  </dialog>`;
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
  .help-btn:hover {
    color: var(--tp-ink);
    border-color: var(--tp-muted);
  }
  .help-text {
    display: grid;
    gap: 8px;
    color: var(--tp-muted);
    font-size: 13.5px;
  }
  .help-text p {
    margin: 0;
  }
  .help-text .touch {
    display: none;
  }
  @media (pointer: coarse) {
    .help-text .touch {
      display: inline;
    }
    .help-text .fine {
      display: none;
    }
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
