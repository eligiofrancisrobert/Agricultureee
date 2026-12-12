import { h } from '../admin/ui.js';

/*
 * Custom dialogs for the Workers page (replace window.confirm / window.prompt).
 * Styling lives in css/farm-manager/workers.css (classes prefixed "wk-dialog").
 */

let active = null;

const TONE_BUTTON = {
    primary: '',
    approve: ' wk-btn--approve',
    reject: ' wk-btn--reject'
};

/** Close the open dialog and resolve its promise with `result`. */
function finishDialog(result) {
    if (!active) return;

    const { overlay, onKey, previouslyFocused, resolve } = active;

    window.removeEventListener('keydown', onKey, true);
    overlay.remove();
    active = null;

    previouslyFocused?.focus?.();
    resolve(result);
}

/** Close any open dialog as "cancelled". Safe to call at any time. */
export function closeDialog() {
    if (active) finishDialog(active.cancelValue);
}

function openDialog({
    title,
    message,
    confirmText = 'Confirm',
    cancelText = 'Cancel',
    tone = 'primary',
    withNote = false,
    noteLabel = 'Review note (optional)'
}) {
    closeDialog();

    return new Promise((resolve) => {
        const uid = `wk-dialog-${Date.now()}`;
        const cancelValue = withNote ? null : false;

        let note = null;

        if (withNote) {
            note = h('textarea', {
                class: 'wk-dialog-note',
                id: `${uid}-note`
            });

            note.rows = 3;
            note.maxLength = 500;
            note.placeholder = 'Add a note for the Warehouse Officer';
        }

        const confirmValue = () => (note ? note.value.trim() : true);

        const cancelButton = h(
            'button',
            {
                class: 'wk-btn wk-btn--ghost',
                type: 'button',
                onclick: () => finishDialog(cancelValue)
            },
            cancelText
        );

        const confirmButton = h(
            'button',
            {
                class: `wk-btn${TONE_BUTTON[tone] ?? ''}`,
                type: 'button',
                onclick: () => finishDialog(confirmValue())
            },
            confirmText
        );

        const dialog = h(
            'div',
            {
                class: `wk-dialog is-${tone}`,
                role: 'dialog',
                'aria-modal': 'true',
                'aria-labelledby': `${uid}-title`,
                'aria-describedby': `${uid}-message`
            },

            h('h3', { class: 'wk-dialog-title', id: `${uid}-title` }, title),
            h('p', { class: 'wk-dialog-message', id: `${uid}-message` }, message),

            note
                ? h(
                    'label',
                    { class: 'wk-dialog-field', for: `${uid}-note` },
                    h('span', {}, noteLabel),
                    note
                )
                : null,

            h(
                'div',
                { class: 'wk-dialog-actions' },
                cancelButton,
                confirmButton
            )
        );

        const overlay = h(
            'div',
            {
                class: 'wk-dialog-overlay',
                onclick: (event) => {
                    if (event.target === overlay) finishDialog(cancelValue);
                }
            },
            dialog
        );

        const onKey = (event) => {
            // Capture phase: stop the request modal underneath from also closing.
            if (event.key === 'Escape') {
                event.preventDefault();
                event.stopImmediatePropagation();
                finishDialog(cancelValue);
                return;
            }

            if (event.key === 'Tab') {
                const focusable = [
                    ...dialog.querySelectorAll('textarea, button:not([disabled])')
                ];

                if (!focusable.length) return;

                const first = focusable[0];
                const last = focusable[focusable.length - 1];

                if (event.shiftKey && document.activeElement === first) {
                    event.preventDefault();
                    last.focus();
                } else if (!event.shiftKey && document.activeElement === last) {
                    event.preventDefault();
                    first.focus();
                }
            }
        };

        window.addEventListener('keydown', onKey, true);
        document.body.append(overlay);

        active = {
            overlay,
            onKey,
            resolve,
            cancelValue,
            previouslyFocused: document.activeElement
        };

        (note || confirmButton).focus();
    });
}

/** Replacement for window.confirm(). Resolves true or false. */
export function confirmDialog(message, options = {}) {
    return openDialog({
        title: options.title || 'Please confirm',
        message,
        confirmText: options.confirmText,
        cancelText: options.cancelText,
        tone: options.tone || 'primary'
    });
}

/**
 * Confirm + optional note in one dialog (replaces confirm() followed by prompt()).
 * Resolves the trimmed note (may be '') when confirmed, or null when cancelled.
 */
export function reviewDialog(options = {}) {
    return openDialog({
        title: options.title || 'Review request',
        message: options.message || '',
        confirmText: options.confirmText,
        cancelText: options.cancelText,
        tone: options.tone || 'primary',
        withNote: true,
        noteLabel: options.noteLabel
    });
}