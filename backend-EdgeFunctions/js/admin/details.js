import {
    h, badge, fmtDate, toast, ROLE, presence, lastLogin
} from './ui.js';

import {
    getApplicantDetails,
    listDocuments,
    getDocumentUrl,
    updateUserPersonalInfo
} from './api.js';

const field = ([label, value]) =>
    h('div', { class: 'field' },
        h('small', {}, label),
        value instanceof Node
            ? value
            : h(
                'b',
                {},
                value === null || value === undefined || value === ''
                    ? '—'
                    : String(value)
            )
    );

function createInput(label, name, value, options = {}) {
    const wrapper = h('label', {
        class: 'field edit-user-field'
    });

    wrapper.append(
        h('small', {}, label)
    );

    const input = document.createElement(
        options.multiline ? 'textarea' : 'input'
    );

    input.name = name;
    input.value = value ?? '';
    input.required = Boolean(options.required);

    if (options.multiline) {
        input.rows = 3;
    } else {
        input.type = options.type || 'text';
    }

    input.autocomplete = 'off';
    input.className = 'input';

    wrapper.append(input);

    return { wrapper, input };
}

/** Create a document row whose button requests a temporary viewing URL. */
function docRow(doc) {
    const btn = h(
        'button',
        {
            class: 'btn ghost',
            type: 'button'
        },
        'View document'
    );

    btn.addEventListener('click', async () => {
        if (btn.disabled) return;

        btn.disabled = true;
        btn.textContent = 'Preparing document...';

        try {
            const url = await getDocumentUrl(doc.id);

            if (!window.open(url, '_blank', 'noopener,noreferrer')) {
                toast('The browser blocked the new tab. Allow pop-ups and try again.');
            }
        } catch (err) {
            console.error('Document viewing failed:', err);
            toast('Could not open the document. Check the browser console.');
        } finally {
            btn.disabled = false;
            btn.textContent = 'View document';
        }
    });

    return h(
        'div',
        { class: 'doc' },
        h(
            'span',
            {},
            `${String(doc.document_type ?? 'Document').replaceAll('_', ' ')} (${doc.review_status ?? 'Unknown'})`
        ),
        btn
    );
}

/**
 * Open the personal information editor.
 */
function openEditPersonalInfo(app, onSaved) {
    document.getElementById('editUserDialog')?.remove();

    const firstName = createInput(
        'First name',
        'first_name',
        app.first_name,
        { required: true }
    );

    const middleName = createInput(
        'Middle name',
        'middle_name',
        app.middle_name
    );

    const surname = createInput(
        'Surname',
        'surname',
        app.surname,
        { required: true }
    );

    const suffix = createInput(
        'Suffix',
        'suffix',
        app.suffix
    );

    const phone = createInput(
        'Phone number',
        'phone',
        app.phone,
        { type: 'tel' }
    );

    const address = createInput(
        'Residential address',
        'residential_address',
        app.residential_address,
        { multiline: true }
    );

    const email = createInput(
        'Email address',
        'email',
        app.email
    );

    email.input.disabled = true;
    email.input.title = 'Email address cannot be changed through this form.';

    const message = h('p', {
        class: 'msg',
        hidden: true
    });

    const saveButton = h(
        'button',
        {
            class: 'btn',
            type: 'submit'
        },
        'Save Changes'
    );

    const cancelButton = h(
        'button',
        {
            class: 'btn ghost',
            type: 'button',
            onclick: () => dialog.close()
        },
        'Cancel'
    );

    const form = h(
        'form',
        { class: 'edit-user-form' },

        h('div', { class: 'fields' },
            firstName.wrapper,
            middleName.wrapper,
            surname.wrapper,
            suffix.wrapper,
            phone.wrapper,
            address.wrapper,
            email.wrapper
        ),

        message,

        h(
            'div',
            { class: 'toolbar' },
            cancelButton,
            saveButton
        )
    );

    const dialog = h(
        'dialog',
        {
            id: 'editUserDialog',
            class: 'details',
            'aria-label': 'Edit personal information'
        },

        h(
            'div',
            { class: 'card-head' },
            h('h2', {}, 'Edit Personal Information'),
            h(
                'button',
                {
                    class: 'btn ghost',
                    type: 'button',
                    onclick: () => dialog.close()
                },
                'Close'
            )
        ),

        h(
            'p',
            { class: 'muted' },
            'Update the registered user information below.'
        ),

        form
    );

    dialog.addEventListener('close', () => dialog.remove());

    dialog.addEventListener('click', (event) => {
        if (event.target === dialog) {
            dialog.close();
        }
    });

    form.addEventListener('submit', async (event) => {
        event.preventDefault();

        if (saveButton.disabled) return;

        saveButton.disabled = true;
        saveButton.textContent = 'Saving...';
        message.hidden = true;
        message.textContent = '';

        const formData = {
            first_name: firstName.input.value,
            middle_name: middleName.input.value,
            surname: surname.input.value,
            suffix: suffix.input.value,
            phone: phone.input.value,
            residential_address: address.input.value
        };

        try {
            const updatedUser = await updateUserPersonalInfo(
                app.id,
                formData
            );

            Object.assign(app, updatedUser);

            toast('User personal information updated successfully.');

            dialog.close();

            if (typeof onSaved === 'function') {
                await onSaved(updatedUser);
            }
        } catch (err) {
            console.error('Personal information update failed:', err);

            message.textContent =
                err.message || 'Could not update personal information.';

            message.className = 'msg error';
            message.hidden = false;
        } finally {
            saveButton.disabled = false;
            saveButton.textContent = 'Save Changes';
        }
    });

    document.body.append(dialog);
    dialog.showModal();
}

/**
 * Open an applicant detail dialog and load role-specific details and documents.
 * @param {object} app Applicant profile normalized by the admin API.
 * @param {(status: string) => Promise<void>} [onDecide] Optional approval callback.
 * @param {() => Promise<void>} [onUpdated] Optional callback after personal information is saved.
 */
export function openDetails(app, onDecide, onUpdated) {
    document.getElementById('detailsDialog')?.remove();

    const extra = h(
        'div',
        { class: 'fields' },
        h('p', { class: 'muted' }, 'Loading...')
    );

    const docs = h(
        'div',
        {},
        h('p', { class: 'muted' }, 'Loading documents...')
    );

    const decide = (status) => async () => {
        await onDecide(status);
        dialog.close();
    };

    const editButton = h(
        'button',
        {
            class: 'btn',
            type: 'button',
            onclick: () => openEditPersonalInfo(app, async (updatedUser) => {
                Object.assign(app, updatedUser);

                personalFields.replaceChildren(
                    ...[
                        ['Full name', app.full_name || app.name],
                        ['First name', app.first_name],
                        ['Middle name', app.middle_name],
                        ['Surname', app.surname],
                        ['Suffix', app.suffix],
                        ['Email', app.email],
                        ['Phone', app.phone],
                        ['Residential address', app.residential_address],
                        ['Role', ROLE[app.role]?.label?.slice(0, -1) ?? app.role],
                        ['Status', badge(app.status)],
                        ['Date submitted', fmtDate(app.joined)],
                        ['Last login', lastLogin(app)],
                        ['Presence', presence(app)]
                    ].map(field)
                );

                if (typeof onUpdated === 'function') {
                    await onUpdated();
                }
            })
        },
        'Edit Information'
    );

    const personalFields = h(
        'div',
        { class: 'fields' },
        [
            ['Full name', app.full_name || app.name],
            ['First name', app.first_name],
            ['Middle name', app.middle_name],
            ['Surname', app.surname],
            ['Suffix', app.suffix],
            ['Email', app.email],
            ['Phone', app.phone],
            ['Residential address', app.residential_address],
            ['Role', ROLE[app.role]?.label?.slice(0, -1) ?? app.role],
            ['Status', badge(app.status)],
            ['Date submitted', fmtDate(app.joined)],
            ['Last login', lastLogin(app)],
            ['Presence', presence(app)]
        ].map(field)
    );

    const dialog = h(
        'dialog',
        {
            id: 'detailsDialog',
            class: 'details',
            'aria-label': 'Application details'
        },

        h(
            'div',
            { class: 'card-head' },
            h('h2', {}, 'Application details'),
            h(
                'button',
                {
                    class: 'btn ghost',
                    type: 'button',
                    onclick: () => dialog.close()
                },
                'Close'
            )
        ),

        h('h3', {}, 'Personal information'),

        personalFields,

        h(
            'div',
            { class: 'toolbar' },
            editButton
        ),

        h('h3', {}, 'Additional information'),
        extra,

        h('h3', {}, 'Registration documents'),
        docs,

        onDecide && app.status === 'pending'
            ? h(
                'div',
                { class: 'toolbar' },
                h(
                    'button',
                    {
                        class: 'btn',
                        type: 'button',
                        onclick: decide('active')
                    },
                    'Approve'
                ),
                h(
                    'button',
                    {
                        class: 'btn danger',
                        type: 'button',
                        onclick: decide('rejected')
                    },
                    'Reject'
                )
            )
            : null
    );

    dialog.addEventListener('close', () => dialog.remove());

    dialog.addEventListener('click', (event) => {
        if (event.target === dialog) {
            dialog.close();
        }
    });

    document.body.append(dialog);
    dialog.showModal();

    getApplicantDetails(app)
        .then((rows) => {
            extra.replaceChildren(
                ...(rows.length
                    ? rows.map(field)
                    : [
                        h(
                            'p',
                            { class: 'muted' },
                            'No extra details for this role.'
                        )
                    ])
            );
        })
        .catch((err) => {
            console.error('Failed to load applicant details:', err);

            extra.replaceChildren(
                h(
                    'p',
                    { class: 'msg error' },
                    'Some additional information could not be loaded. Check the browser console and Supabase permissions.'
                )
            );
        });

    listDocuments(app.id)
        .then((list) => {
            docs.replaceChildren(
                ...(list.length
                    ? list.map(docRow)
                    : [
                        h(
                            'p',
                            { class: 'muted' },
                            'No registration documents found for this applicant.'
                        )
                    ])
            );
        })
        .catch((err) => {
            console.error('Failed to load registration documents:', err);

            docs.replaceChildren(
                h(
                    'p',
                    { class: 'msg error' },
                    'Could not load documents. Check the browser console and Edge Function logs.'
                )
            );
        });
}