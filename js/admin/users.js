
import {
    h, table, badge, select, fmtDate, toast, pageHead, ROLE
} from './ui.js';

import {
    listUsers,
    listDeletedUsers,
    listLoginSecurityAccounts,
    unlockLoginAccount,
    setUserStatus,
    softDeleteUser,
    restoreUser
} from './api.js';

import { openDetails } from './details.js';

const HEADINGS = {
    '': ['Users', 'Every registered account, including pending ones.'],
    pending: ['Pending accounts', 'Accounts waiting for approval.'],
    active: ['Active users', 'Approved accounts.'],
    suspended: ['Suspended users', 'Accounts blocked from signing in.'],
    rejected: ['Rejected accounts', 'Applications that were declined.'],
    deleted: ['Deleted users', 'Soft-deleted accounts that can still be restored.']
};

// --- User avatar and initials ------------------------------------------------

const getInitials = (user) => {
    const name = String(user.name || '').trim();

    if (name) {
        return name
            .split(/\s+/)
            .slice(0, 2)
            .map(part => part.charAt(0).toUpperCase())
            .join('');
    }

    return String(user.email || 'U')
        .trim()
        .charAt(0)
        .toUpperCase();
};

const renderUser = (user) => {
    const wrapper = h('div', { class: 'person' });

    const avatar = h('div', {
        class: 'user-profile-avatar',
        style: [
            'width:42px',
            'height:42px',
            'min-width:42px',
            'border-radius:50%',
            'overflow:hidden',
            'display:flex',
            'align-items:center',
            'justify-content:center',
            'background:var(--mint)',
            'flex-shrink:0'
        ].join(';')
    });

    const initials = h('span', {
        style: [
            'font-size:14px',
            'font-weight:600',
            'color:var(--primary-color)',
            'line-height:1',
            'text-transform:uppercase',
            'user-select:none'
        ].join(';')
    }, getInitials(user));

    const imageUrl = user.avatar_url || user.avatar_path || null;

    // Show initials first. Replace with profile picture only when it loads.
    avatar.append(initials);

    if (imageUrl) {
        const image = h('img', {
            src: imageUrl,
            alt: `${user.name || 'User'} profile picture`,
            loading: 'lazy',
            style: [
                'width:100%',
                'height:100%',
                'object-fit:cover',
                'object-position:center',
                'border-radius:50%',
                'display:block'
            ].join(';')
        });

        image.addEventListener('load', () => {
            initials.remove();
        });

        image.addEventListener('error', () => {
            image.remove();
        });

        avatar.append(image);
    }

    wrapper.append(
        avatar,
        h('div', {}, h('b', {}, user.name || user.email || 'Unknown User'))
    );

    return wrapper;
};

// --- Confirm modal -----------------------------------------------------------

const confirmModal = ({
    title,
    message,
    confirmText = 'Confirm',
    cancelText = 'Cancel',
    danger = false
}) => new Promise((resolve) => {
    const previouslyFocused = document.activeElement;

    const close = (result) => {
        document.removeEventListener('keydown', onKey);
        overlay.remove();
        previouslyFocused?.focus?.();
        resolve(result);
    };

    const onKey = (e) => {
        if (e.key === 'Escape') close(false);
    };

    const confirmBtn = h('button', {
        class: danger ? 'btn danger' : 'btn',
        type: 'button',
        onclick: () => close(true)
    }, confirmText);

    const overlay = h('div', {
        class: 'modal-overlay',
        onclick: (e) => {
            if (e.target === overlay) close(false);
        }
    },
        h('div', {
            class: 'modal-box',
            role: 'dialog',
            'aria-modal': 'true',
            'aria-labelledby': 'confirm-modal-title'
        },
            h('h3', { id: 'confirm-modal-title' }, title),
            h('p', { class: 'modal-message' }, message),
            h('div', { class: 'modal-actions' },
                h('button', {
                    class: 'btn ghost',
                    type: 'button',
                    onclick: () => close(false)
                }, cancelText),
                confirmBtn
            )
        )
    );

    document.addEventListener('keydown', onKey);
    document.body.append(overlay);
    confirmBtn.focus();
});

// --- Rejection reason modal --------------------------------------------------

const rejectionReasonModal = (user) => new Promise((resolve) => {
    const previouslyFocused = document.activeElement;

    const reasonInput = h('textarea', {
        class: 'form-control',
        rows: '4',
        placeholder: 'Enter the reason for rejecting this application...',
        maxlength: '1000',
        required: true,
        'aria-label': 'Rejection reason'
    });

    const errorMessage = h('p', {
        class: 'msg error',
        hidden: true
    }, 'Please provide a rejection reason.');

    const cancelBtn = h('button', {
        class: 'btn ghost',
        type: 'button',
        onclick: () => close(null)
    }, 'Cancel');

    const rejectBtn = h('button', {
        class: 'btn danger',
        type: 'button',
        onclick: () => {
            const reason = reasonInput.value.trim();

            if (!reason) {
                errorMessage.hidden = false;
                reasonInput.focus();
                return;
            }

            close(reason);
        }
    }, 'Reject Application');

    const close = (result) => {
        document.removeEventListener('keydown', onKey);
        overlay.remove();
        previouslyFocused?.focus?.();
        resolve(result);
    };

    const onKey = (e) => {
        if (e.key === 'Escape') close(null);

        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            rejectBtn.click();
        }
    };

    const overlay = h('div', {
        class: 'modal-overlay',
        onclick: (e) => {
            if (e.target === overlay) close(null);
        }
    },
        h('div', {
            class: 'modal-box',
            role: 'dialog',
            'aria-modal': 'true',
            'aria-labelledby': 'rejection-modal-title'
        },
            h('h3', { id: 'rejection-modal-title' }, 'Reject Application'),
            h('p', { class: 'modal-message' },
                `Provide a reason for rejecting ${user.name || user.email}.`
            ),
            reasonInput,
            errorMessage,
            h('p', { class: 'modal-message' },
                'This reason will be included in the rejection notification email.'
            ),
            h('div', { class: 'modal-actions' },
                cancelBtn,
                rejectBtn
            )
        )
    );

    document.addEventListener('keydown', onKey);
    document.body.append(overlay);
    reasonInput.focus();
});

// --- Main users page ---------------------------------------------------------

export async function render(root, ctx) {
    const status = HEADINGS[ctx.sub] !== undefined ? ctx.sub : '';
    const filter = { role: 'all' };
    const holder = h('div');

    // --- Change user status --------------------------------------------------

    const change = async (user, next, doneText) => {
        try {
            let reason = '';

            if (next === 'rejected') {
                reason = await rejectionReasonModal(user);
                if (reason === null) return;
            }

            const result = await setUserStatus(user, next, reason);

            if (next === 'rejected' && result?.emailSent === false) {
                toast(
                    `${user.name} was rejected, but the notification email could not be sent.`
                );
            } else {
                toast(`${doneText} ${user.name}`);
            }

            await draw();
            ctx.refreshBadge();
        } catch (err) {
            console.error('Could not update user:', err);
            toast(err.message || 'Could not update this user.');
        }
    };

    // --- Unlock account ------------------------------------------------------

    const unlockAccount = async (user) => {
        const confirmed = await confirmModal({
            title: 'Unlock this account?',
            message:
                `${user.name || user.email} will be unlocked.\n\n` +
                'This will reset failed login attempts and remove the login lockdown.\n\n' +
                'It will NOT change the account approval, rejection, or suspension status.',
            confirmText: 'Unlock Account'
        });

        if (!confirmed) return;

        try {
            await unlockLoginAccount(user.id);
            toast(`${user.name || user.email} has been unlocked.`);
            await draw();
            ctx.refreshBadge();
        } catch (err) {
            console.error('Account unlock failed:', err);
            toast(err.message || 'Could not unlock this account.');
        }
    };

    // --- Soft delete account -------------------------------------------------

    const softDelete = async (user) => {
        const confirmed = await confirmModal({
            title: 'Soft-delete this account?',
            message:
                `${user.name || user.email} will be moved to Deleted Users.\n\n` +
                'The Auth account and historical records will be retained. ' +
                'You can restore this account later.',
            confirmText: 'Soft Delete',
            danger: true
        });

        if (!confirmed) return;

        try {
            await softDeleteUser(user.id);
            toast(`${user.name || user.email} was moved to Deleted Users.`);
            await draw();
            ctx.refreshBadge();
        } catch (err) {
            console.error('Soft deletion failed:', err);
            toast(err.message || 'Could not soft-delete this account.');
        }
    };

    // --- Restore account -----------------------------------------------------

    const restoreAccount = async (user) => {
        const confirmed = await confirmModal({
            title: 'Restore this account?',
            message:
                `${user.name || user.email} will be restored.\n\n` +
                'This will remove the soft-delete marker and return the account ' +
                'to Suspended status. The user will not be able to sign in.',
            confirmText: 'Restore Account'
        });

        if (!confirmed) return;

        try {
            await restoreUser(user.id);
            toast(`${user.name || user.email} was restored as a suspended account.`);
            await draw();
            ctx.refreshBadge();
        } catch (err) {
            console.error('Account restoration failed:', err);
            toast(err.message || 'Could not restore this account.');
        }
    };

    // --- User actions --------------------------------------------------------

    const actionsFor = (user) => {
        if (status === 'deleted') {
            return [
                h('button', {
                    class: 'btn',
                    type: 'button',
                    onclick: () => restoreAccount(user)
                }, 'Restore Account')
            ];
        }

        return [
            h('button', {
                class: 'btn ghost',
                type: 'button',
                onclick: () => openDetails(
                    user,
                    (nextStatus) => change(
                        user,
                        nextStatus,
                        nextStatus === 'active' ? 'Approved' : 'Rejected'
                    ),
                    async () => {
                        await draw();
                        ctx.refreshBadge();
                    }
                )
            }, 'View details'),

            user.isLocked && h('button', {
                class: 'btn',
                type: 'button',
                onclick: () => unlockAccount(user)
            }, 'Unlock Account'),

            user.status === 'pending' && h('button', {
                class: 'btn',
                type: 'button',
                onclick: () => change(user, 'active', 'Approved')
            }, 'Approve'),

            user.status === 'pending' && h('button', {
                class: 'btn danger',
                type: 'button',
                onclick: () => change(user, 'rejected', 'Rejected')
            }, 'Reject'),

            user.status === 'rejected' && h('button', {
                class: 'btn',
                type: 'button',
                onclick: () => change(user, 'active', 'Approved')
            }, 'Approve'),

            user.status === 'active' && h('button', {
                class: 'btn danger',
                type: 'button',
                onclick: () => change(user, 'suspended', 'Suspended')
            }, 'Suspend'),

            user.status === 'suspended' && h('button', {
                class: 'btn',
                type: 'button',
                onclick: () => change(user, 'active', 'Reactivated')
            }, 'Reactivate'),

            user.status === 'suspended' && h('button', {
                class: 'btn danger',
                type: 'button',
                onclick: () => softDelete(user)
            }, 'Soft Delete')
        ].filter(Boolean);
    };

    // --- Render table --------------------------------------------------------

    const draw = async () => {
        try {
            const q = String(ctx.query || '').toLowerCase();

            const source = status === 'deleted'
                ? await listDeletedUsers()
                : await listUsers();

            const securityAccounts = status === 'deleted'
                ? []
                : await listLoginSecurityAccounts();

            const securityByUserId = new Map(
                securityAccounts.map((account) => [account.user_id, account])
            );

            const usersWithSecurity = source.map((user) => {
                const security = securityByUserId.get(user.id);

                return {
                    ...user,
                    login_locked_at: security?.locked_at ?? null,
                    login_failed_attempts: security?.failed_attempts ?? 0,
                    login_locked_reason: security?.locked_reason ?? null,
                    isLocked: Boolean(security?.locked_at)
                };
            });

            const rows = usersWithSecurity.filter((user) =>
                (status === 'deleted' || !status || user.status === status) &&
                (filter.role === 'all' || user.role === filter.role) &&
                `${user.name} ${user.email}`.toLowerCase().includes(q)
            );

            holder.replaceChildren(
                table([
                    { label: 'User', cell: renderUser },
                    { label: 'Email', cell: (user) => user.email },
                    {
                        label: 'Role',
                        cell: (user) =>
                            ROLE[user.role]?.label?.slice(0, -1) ?? user.role
                    },
                    {
                        label: 'Joined',
                        cell: (user) => fmtDate(user.joined)
                    },
                    {
                        label: 'Status',
                        cell: (user) => {
                            if (status === 'deleted') {
                                return badge('deleted');
                            }

                            return user.isLocked
                                ? badge('locked')
                                : badge(user.status);
                        }
                    },
                    {
                        label: 'Action',
                        cell: (user) => h(
                            'div',
                            { class: 'actions' },
                            ...actionsFor(user)
                        )
                    }
                ], rows, status === 'deleted'
                    ? 'No deleted accounts found.'
                    : status
                        ? `No ${status} accounts match these filters.`
                        : 'No users match these filters.')
            );
        } catch (err) {
            console.error('Failed to load users:', err);

            holder.replaceChildren(
                h(
                    'p',
                    { class: 'msg error' },
                    'Could not load users. Check the browser console and Supabase permissions.'
                )
            );
        }
    };

    // --- Toolbar -------------------------------------------------------------

    const toolbar = [
        select(
            [
                ['all', 'All roles'],
                ['farmer', 'Farmers'],
                ['buyer', 'Buyers'],
                ['supplier', 'Suppliers']
            ],
            filter.role,
            (value) => {
                filter.role = value;
                draw();
            },
            'User role'
        ),

        select(
            [
                ['', 'All statuses'],
                ['pending', 'Pending'],
                ['active', 'Active'],
                ['suspended', 'Suspended'],
                ['rejected', 'Rejected'],
                ['deleted', 'Deleted']
            ],
            status,
            (value) => {
                location.hash = value ? `users/${value}` : 'users';
            },
            'Account status'
        )
    ];

    root.append(
        pageHead(...HEADINGS[status]),
        h(
            'section',
            { class: 'card' },
            h('div', { class: 'toolbar' }, ...toolbar),
            holder
        )
    );

    await draw();
}
