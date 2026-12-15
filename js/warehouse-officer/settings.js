
import { supabase } from '../connection.js';
import { h, toast } from '../admin/ui.js';

const MIN_PASSWORD_LENGTH = 15;
const OTP_LENGTH = 6;
const OTP_COOLDOWN = 60;

const PROFILE_BUCKET = 'change-profile';
const PROFILE_MAX_SIZE = 3 * 1024 * 1024;
const PROFILE_SIGNED_URL_TTL = 3600;
const PROFILE_ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

let cooldownTimer = null;
let activeObjectUrl = null;
let activeProfileModalCleanup = null;

const stopCooldownTimer = () => {
    clearInterval(cooldownTimer);
    cooldownTimer = null;
};

const revokePreviewUrl = () => {
    if (activeObjectUrl) {
        URL.revokeObjectURL(activeObjectUrl);
        activeObjectUrl = null;
    }
};

/* ---------- Data ---------- */

async function loadAccount() {
    const {
        data: { user },
        error
    } = await supabase.auth.getUser();

    if (error) throw error;

    return {
        user,
        userId: user?.id || null,
        email: user?.email || '',
        createdAt: user?.created_at || '',
        lastSignIn: user?.last_sign_in_at || '',
        avatarPath: user?.user_metadata?.avatar_path || null
    };
}

/* ---------- Helpers ---------- */

async function writeAuthAudit(action, targetUserId, oldData = {}, newData = {}) {
    if (!targetUserId) {
        console.warn(`Auth audit skipped: missing user ID for ${action}.`);
        return;
    }

    try {
        const { error } = await supabase.rpc('write_auth_audit', {
            p_action: action,
            p_target_user_id: targetUserId,
            p_old_data: oldData,
            p_new_data: newData
        });

        if (error) {
            console.error(`Warehouse Officer auth audit failed (${action}):`, error);
        }
    } catch (error) {
        console.error(`Warehouse Officer auth audit exception (${action}):`, error);
    }
}

const initials = (name) =>
    (name || 'WO')
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((part) => part[0].toUpperCase())
        .join('');

const formatDay = (value) => {
    const date = new Date(value);

    return value && !Number.isNaN(date.getTime())
        ? date.toLocaleDateString('en-PH', {
            year: 'numeric',
            month: 'short',
            day: 'numeric'
        })
        : '';
};

const formatDateTime = (value) => {
    const date = new Date(value);

    return value && !Number.isNaN(date.getTime())
        ? date.toLocaleString('en-PH', {
            year: 'numeric',
            month: 'short',
            day: 'numeric',
            hour: 'numeric',
            minute: '2-digit'
        })
        : '';
};

function passwordStrength(password) {
    const points = [
        password.length >= MIN_PASSWORD_LENGTH,
        password.length >= 20,
        /[a-z]/.test(password) && /[A-Z]/.test(password),
        /\d/.test(password),
        /[^A-Za-z0-9]/.test(password)
    ].filter(Boolean).length;

    if (points <= 1) return { label: 'Weak', color: 'var(--error)', percent: 25 };
    if (points <= 3) return { label: 'Fair', color: 'var(--warning)', percent: 55 };
    if (points === 4) return { label: 'Good', color: 'var(--success)', percent: 80 };

    return { label: 'Strong', color: 'var(--success)', percent: 100 };
}

const field = (label, value) =>
    h(
        'div',
        { class: 'wo-settings-field' },
        h('small', {}, label),
        h('b', {}, value || 'Not set')
    );

const panelHeader = (title, subtitle, extra = '') =>
    h(
        'div',
        { class: 'wo-settings-panel-header' },
        h('div', {}, h('h3', {}, title), h('p', {}, subtitle)),
        extra
    );

/* ---------- Profile Image ---------- */

async function getProfileImageUrl(avatarPath) {
    if (!avatarPath) return null;

    try {
        const { data, error } = await supabase.storage
            .from(PROFILE_BUCKET)
            .createSignedUrl(avatarPath, PROFILE_SIGNED_URL_TTL);

        if (error) {
            console.error('Failed to load Warehouse Officer profile image:', error);
            return null;
        }

        return data?.signedUrl || null;
    } catch (error) {
        console.error('Warehouse Officer profile image error:', error);
        return null;
    }
}

function createProfileImage(name, signedUrl, className = 'wo-profile-avatar') {
    const avatar = h(
        'span',
        {
            class: className,
            role: 'button',
            tabindex: '0',
            title: 'Change profile picture',
            'aria-label': 'Change profile picture'
        },
        initials(name)
    );

    avatar.style.cursor = 'pointer';

    if (signedUrl) {
        const image = document.createElement('img');

        image.src = signedUrl;
        image.alt = 'Profile picture';
        image.loading = 'eager';
        image.decoding = 'async';

        image.style.cssText = `
            position: absolute;
            inset: 0;
            width: 100%;
            height: 100%;
            object-fit: cover;
            object-position: center 20%;
            border-radius: 50%;
            pointer-events: none;
        `;

        image.addEventListener('error', () => {
            image.remove();
            avatar.textContent = initials(name);
        }, { once: true });

        avatar.style.position = 'relative';
        avatar.style.overflow = 'hidden';
        avatar.append(image);
    }

    return avatar;
}

function updateTopbarAvatar(name, signedUrl) {
    const avatar = document.getElementById('woAvatar');

    if (!avatar) return;

    avatar.replaceChildren(document.createTextNode(initials(name)));
    avatar.setAttribute('aria-label', 'Open Settings');
    avatar.setAttribute('title', 'Settings');

    if (!signedUrl) return;

    const image = document.createElement('img');

    image.src = signedUrl;
    image.alt = 'Profile picture';
    image.loading = 'eager';
    image.decoding = 'async';

    image.style.cssText = `
        position: absolute;
        inset: 0;
        width: 100%;
        height: 100%;
        object-fit: cover;
        object-position: center 20%;
        border-radius: 50%;
        pointer-events: none;
    `;

    image.addEventListener('error', () => {
        image.remove();
        avatar.textContent = initials(name);
    }, { once: true });

    avatar.style.position = 'relative';
    avatar.style.overflow = 'hidden';
    avatar.append(image);
}

/* ---------- Change Profile Modal ---------- */

function createChangeProfileModal(user, onSuccess, currentAvatarUrl = null) {
    let selectedFile = null;
    let uploading = false;

    const name = user?.user_metadata?.full_name ||
        user?.user_metadata?.fullName ||
        'Warehouse Officer';

    const modal = h('div', { class: 'wo-profile-modal' });

    modal.hidden = true;
    modal.style.cssText = `
        position: fixed;
        inset: 0;
        z-index: 99999;
        display: none;
        align-items: center;
        justify-content: center;
        padding: 20px;
        background: rgba(0, 0, 0, 0.55);
        backdrop-filter: blur(4px);
    `;

    const dialog = h(
        'div',
        {
            class: 'wo-profile-modal-dialog',
            role: 'dialog',
            'aria-modal': 'true',
            'aria-labelledby': 'woProfileModalTitle'
        }
    );

    dialog.style.cssText = `
        width: 100%;
        max-width: 440px;
        padding: 26px;
        border-radius: 18px;
        background: var(--surface-card);
        color: var(--primary-text);
        border: 1px solid var(--border);
        box-shadow: 0 20px 60px rgba(0,0,0,.25);
    `;

    const preview = h(
        'div',
        { class: 'wo-profile-upload-preview' },
        initials(name)
    );

    preview.style.cssText = `
        position: relative;
        width: 116px;
        height: 116px;
        margin: 18px auto;
        display: flex;
        align-items: center;
        justify-content: center;
        overflow: hidden;
        border-radius: 50%;
        border: 3px solid var(--primary-color);
        background: var(--background);
        color: var(--primary-text);
        font-size: 34px;
        font-weight: 600;
    `;

    const previewImage = document.createElement('img');

    previewImage.alt = 'Profile picture preview';
    previewImage.hidden = true;

    previewImage.style.cssText = `
        position: absolute;
        inset: 0;
        width: 100%;
        height: 100%;
        object-fit: cover;
        object-position: center 20%;
        border-radius: 50%;
    `;

    previewImage.addEventListener('error', () => {
        previewImage.hidden = true;
        previewImage.removeAttribute('src');
    });

    preview.append(previewImage);

    // Display the current saved avatar immediately.
    if (currentAvatarUrl) {
        previewImage.src = currentAvatarUrl;
        previewImage.hidden = false;
    }

    const fileInput = h('input', {
        type: 'file',
        accept: 'image/jpeg,image/png,image/webp',
        class: 'wo-form-input'
    });

    const fileInfo = h(
        'small',
        { class: 'muted' },
        'JPG, PNG, or WEBP. Maximum file size: 3 MB.'
    );

    const message = h('p', { class: 'wo-settings-msg error' });
    message.hidden = true;

    const saveButton = h(
        'button',
        { class: 'wo-button', type: 'button' },
        'Save profile picture'
    );

    const cancelButton = h(
        'button',
        { class: 'wo-button wo-button-secondary', type: 'button' },
        'Cancel'
    );

    const closeButton = h(
        'button',
        {
            class: 'wo-button wo-button-secondary',
            type: 'button',
            'aria-label': 'Close'
        },
        '×'
    );

    const showMessage = (text) => {
        message.textContent = text;
        message.hidden = false;
    };

    const clearMessage = () => {
        message.textContent = '';
        message.hidden = true;
    };

    const restoreCurrentPreview = () => {
        if (currentAvatarUrl) {
            previewImage.src = currentAvatarUrl;
            previewImage.hidden = false;
        } else {
            previewImage.hidden = true;
            previewImage.removeAttribute('src');
        }
    };

    const closeModal = (force = false) => {
        if (uploading && !force) return;

        modal.hidden = true;
        modal.style.display = 'none';

        fileInput.value = '';
        selectedFile = null;

        revokePreviewUrl();
        restoreCurrentPreview();
        clearMessage();

        fileInfo.textContent =
            'JPG, PNG, or WEBP. Maximum file size: 3 MB.';
    };

    const openModal = () => {
        if (uploading) return;

        clearMessage();

        fileInput.value = '';
        selectedFile = null;

        revokePreviewUrl();

        // Always restore the currently saved avatar when opening.
        restoreCurrentPreview();

        fileInfo.textContent =
            'JPG, PNG, or WEBP. Maximum file size: 3 MB.';

        modal.hidden = false;
        modal.style.display = 'flex';

        closeButton.focus();
    };

    fileInput.addEventListener('change', () => {
        clearMessage();

        const file = fileInput.files?.[0];

        if (!file) {
            selectedFile = null;
            restoreCurrentPreview();
            return;
        }

        if (!PROFILE_ALLOWED_TYPES.includes(file.type)) {
            fileInput.value = '';
            selectedFile = null;
            restoreCurrentPreview();
            showMessage('Invalid image format. Please select a JPG, PNG, or WEBP image.');
            return;
        }

        if (file.size > PROFILE_MAX_SIZE) {
            fileInput.value = '';
            selectedFile = null;
            restoreCurrentPreview();
            showMessage('Image must not exceed 3 MB.');
            return;
        }

        selectedFile = file;

        revokePreviewUrl();
        activeObjectUrl = URL.createObjectURL(file);

        previewImage.src = activeObjectUrl;
        previewImage.hidden = false;

        fileInfo.textContent =
            `${file.name} · ${(file.size / 1024 / 1024).toFixed(2)} MB`;
    });

    cancelButton.addEventListener('click', () => closeModal());
    closeButton.addEventListener('click', () => closeModal());

    modal.addEventListener('click', (event) => {
        if (event.target === modal) closeModal();
    });

    const keydownHandler = (event) => {
        if (event.key === 'Escape' && !modal.hidden) {
            closeModal();
        }
    };

    document.addEventListener('keydown', keydownHandler);

    saveButton.addEventListener('click', async () => {
        if (uploading) return;

        clearMessage();

        if (!selectedFile) {
            showMessage('Please select a profile picture first.');
            return;
        }

        if (!user?.id) {
            showMessage('Unable to identify your account. Please log in again.');
            return;
        }

        uploading = true;

        saveButton.disabled = true;
        cancelButton.disabled = true;
        closeButton.disabled = true;
        fileInput.disabled = true;
        saveButton.textContent = 'Uploading...';

        let uploadedPath = null;

        try {
            const oldAvatarPath = user.user_metadata?.avatar_path || null;

            const extension = selectedFile.type === 'image/jpeg'
                ? 'jpg'
                : selectedFile.type === 'image/png'
                    ? 'png'
                    : 'webp';

            uploadedPath = `${user.id}/profile-${Date.now()}.${extension}`;

            const { error: uploadError } = await supabase.storage
                .from(PROFILE_BUCKET)
                .upload(uploadedPath, selectedFile, {
                    cacheControl: '3600',
                    contentType: selectedFile.type,
                    upsert: false
                });

            if (uploadError) throw uploadError;

            saveButton.textContent = 'Saving profile...';

            const { data: updateData, error: metadataError } =
                await supabase.auth.updateUser({
                    data: { avatar_path: uploadedPath }
                });

            if (metadataError) {
                await supabase.storage
                    .from(PROFILE_BUCKET)
                    .remove([uploadedPath]);

                throw metadataError;
            }

            if (updateData?.user) {
                user.user_metadata = updateData.user.user_metadata;
            } else {
                user.user_metadata = {
                    ...user.user_metadata,
                    avatar_path: uploadedPath
                };
            }

            const signedUrl = await getProfileImageUrl(uploadedPath);

            if (!signedUrl) {
                throw new Error('Profile picture was saved, but its preview URL could not be generated. Refresh the page.');
            }

            // Update the current avatar used by this modal.
            currentAvatarUrl = signedUrl;

            updateTopbarAvatar(name, signedUrl);

            await onSuccess?.({
                avatarPath: uploadedPath,
                oldAvatarPath,
                signedUrl
            });

            closeModal(true);

            toast('Profile picture updated successfully.');

        } catch (error) {
            console.error('Warehouse Officer profile upload failed:', error);

            showMessage(
                error?.message ||
                'Unable to update your profile picture. Please try again.'
            );
        } finally {
            uploading = false;

            saveButton.disabled = false;
            cancelButton.disabled = false;
            closeButton.disabled = false;
            fileInput.disabled = false;

            saveButton.textContent = 'Save profile picture';
        }
    });

    dialog.append(
        h(
            'div',
            {
                class: 'wo-profile-modal-header',
                style: 'display:flex;align-items:center;justify-content:space-between;gap:12px;'
            },
            h('h3', { id: 'woProfileModalTitle' }, 'Change Profile Picture'),
            closeButton
        ),
        preview,
        h(
            'div',
            { class: 'wo-settings-form-field' },
            h('label', {}, 'Choose a profile picture'),
            fileInput,
            fileInfo
        ),
        message,
        h(
            'div',
            {
                class: 'wo-settings-actions',
                style: 'display:flex;justify-content:flex-end;gap:10px;margin-top:20px;'
            },
            cancelButton,
            saveButton
        )
    );

    modal.append(dialog);

    return {
        element: modal,
        open: openModal,
        cleanup: () => {
            document.removeEventListener('keydown', keydownHandler);
            closeModal(true);
            revokePreviewUrl();
            modal.remove();
        }
    };
}

/* ---------- Panels ---------- */

function profilePanel(staff, farm, account, signedUrl, openChangeProfile) {
    const name = staff?.full_name?.trim() || 'Warehouse Officer';
    const isActive = Number(staff?.status_id) === 1;

    const avatar = createProfileImage(name, signedUrl);

    const activateAvatar = (event) => {
        if (
            event.type === 'click' ||
            event.key === 'Enter' ||
            event.key === ' '
        ) {
            if (event.type === 'keydown') event.preventDefault();
            openChangeProfile();
        }
    };

    avatar.addEventListener('click', activateAvatar);
    avatar.addEventListener('keydown', activateAvatar);

    const copyEmail = account.email
        ? h(
            'button',
            {
                class: 'wo-button wo-button-secondary',
                type: 'button'
            },
            'Copy email'
        )
        : '';

    if (account.email) {
        copyEmail.addEventListener('click', async () => {
            try {
                await navigator.clipboard.writeText(account.email);
                toast('Email copied.');
            } catch (error) {
                console.error('Copy failed:', error);
                toast('Could not copy the email.');
            }
        });
    }

    return h(
        'section',
        { class: 'wo-settings-panel' },
        panelHeader(
            'Profile',
            'Your account details',
            h('span', { class: 'wo-pill' }, 'Warehouse Officer')
        ),
        h(
            'div',
            { class: 'wo-profile-head' },
            avatar,
            h(
                'div',
                { class: 'wo-profile-main' },
                h('b', {}, name),
                h('small', {}, account.email || 'No email on file')
            ),
            copyEmail
        ),
        h(
            'div',
            { class: 'wo-settings-fields' },
            field('Full name', name),
            field('Email', account.email),
            field('Role', 'Warehouse Officer'),
            field('Staff ID', staff?.staff_id),
            field('Account status', isActive ? 'Active' : 'Inactive'),
            field('Assigned farm', farm?.farm_name),
            field('Farm location', farm?.farm_location),
            field('Member since', formatDay(account.createdAt)),
            field('Last sign-in', formatDateTime(account.lastSignIn))
        )
    );
}

function appearancePanel() {
    const html = document.documentElement;

    const toggle = h('input', {
        type: 'checkbox',
        'aria-label': 'Dark mode'
    });

    toggle.checked = html.dataset.theme === 'dark';

    toggle.addEventListener('change', () => {
        const next = toggle.checked ? 'dark' : 'light';

        html.dataset.theme = next;

        try {
            localStorage.setItem('theme', next);
        } catch (error) {
            console.warn('Unable to save theme preference:', error);
        }
    });

    return h(
        'section',
        { class: 'wo-settings-panel' },
        panelHeader('Appearance', 'Choose how the dashboard looks'),
        h(
            'ul',
            { class: 'wo-settings-list' },
            h(
                'li',
                {},
                h(
                    'div',
                    {},
                    h('p', {}, 'Dark mode'),
                    h('small', {}, 'Use a darker theme that is easier on the eyes.')
                ),
                h('label', { class: 'wo-switch' }, toggle, h('span'))
            )
        )
    );
}

/* ============================================================
   SECURITY PANEL
   MANDATORY FRESH OTP FOR EVERY PASSWORD CHANGE
   ============================================================ */

function securityPanel(email, userId) {
    const message = h('p', { class: 'wo-settings-msg error' });
    message.hidden = true;

    const newPassword = h('input', {
        class: 'wo-form-input',
        id: 'woNewPassword',
        type: 'password',
        autocomplete: 'new-password',
        placeholder: `At least ${MIN_PASSWORD_LENGTH} characters`
    });

    const confirmPassword = h('input', {
        class: 'wo-form-input',
        id: 'woConfirmPassword',
        type: 'password',
        autocomplete: 'new-password',
        placeholder: 'Re-enter the new password'
    });

    const submit = h(
        'button',
        { class: 'wo-button', type: 'submit' },
        'Send OTP'
    );

    const strengthFill = h('div', { class: 'wo-strength-fill' });
    const strengthText = h('small', {});

    const strength = h(
        'div',
        { class: 'wo-strength', 'aria-live': 'polite' },
        h('div', { class: 'wo-strength-bar' }, strengthFill),
        strengthText
    );

    strength.hidden = true;

    newPassword.addEventListener('input', () => {
        if (!newPassword.value) {
            strength.hidden = true;
            return;
        }

        const result = passwordStrength(newPassword.value);

        strength.hidden = false;
        strengthFill.style.width = `${result.percent}%`;
        strengthFill.style.background = result.color;
        strengthText.textContent = `Password strength: ${result.label}`;
    });

    const showToggle = h('input', {
        type: 'checkbox',
        id: 'woShowPasswords'
    });

    showToggle.addEventListener('change', () => {
        const type = showToggle.checked ? 'text' : 'password';

        newPassword.type = type;
        confirmPassword.type = type;
    });

    let otpSent = false;
    let verified = false;
    let submitting = false;
    let recoverySessionEstablished = false;

    const otpInput = h('input', {
        class: 'wo-form-input',
        id: 'woOtp',
        type: 'text',
        inputmode: 'numeric',
        autocomplete: 'one-time-code',
        maxlength: String(OTP_LENGTH),
        placeholder: `Enter your ${OTP_LENGTH}-digit verification code`
    });

    otpInput.addEventListener('input', () => {
        otpInput.value = otpInput.value.replace(/\D/g, '').slice(0, OTP_LENGTH);
    });

    const resend = h(
        'button',
        { class: 'wo-button wo-button-secondary', type: 'button' },
        'Resend code'
    );

    const otpBox = h(
        'div',
        { class: 'wo-settings-form-field' },
        h('label', { for: 'woOtp' }, 'Verification code (OTP)'),
        otpInput,
        resend
    );

    otpBox.hidden = true;
    resend.hidden = true;

    const buttonText = () => {
        if (!otpSent) return 'Send OTP';
        if (!verified) return 'Verify OTP';
        return 'Change password';
    };

    const showError = (text) => {
        message.textContent = text;
        message.hidden = false;
    };

    const clearError = () => {
        message.textContent = '';
        message.hidden = true;
    };

    const resetResend = () => {
        stopCooldownTimer();
        resend.disabled = false;
        resend.textContent = 'Resend code';
    };

    const startCooldown = () => {
        let seconds = OTP_COOLDOWN;

        stopCooldownTimer();

        resend.disabled = true;
        resend.textContent = `Resend code (${seconds}s)`;

        cooldownTimer = setInterval(() => {
            seconds -= 1;

            if (seconds <= 0) {
                resetResend();
                return;
            }

            resend.textContent = `Resend code (${seconds}s)`;
        }, 1000);
    };

    const sendOtp = async () => {
        if (!email) {
            throw new Error('Your account email address is unavailable.');
        }

        verified = false;
        recoverySessionEstablished = false;

        otpInput.value = '';
        otpInput.disabled = false;

        const { error } = await supabase.auth.resetPasswordForEmail(email);

        if (error) throw error;

        otpSent = true;
        otpBox.hidden = false;
        resend.hidden = false;

        startCooldown();

        toast('Verification code sent to your email.');
    };

    const verifyRecoveryOtp = async () => {
        const code = otpInput.value.trim();

        if (!new RegExp(`^\\d{${OTP_LENGTH}}$`).test(code)) {
            throw new Error(`Enter the valid ${OTP_LENGTH}-digit verification code.`);
        }

        const { error } = await supabase.auth.verifyOtp({
            email,
            token: code,
            type: 'recovery'
        });

        if (error) {
            console.error('Recovery OTP verification failed:', error);
            throw new Error('Wrong or expired verification code. Please try again.');
        }

        verified = true;
        recoverySessionEstablished = true;
        otpInput.disabled = true;

        toast('Verification successful.');
    };

    const updatePassword = async () => {
        if (!otpSent || !verified || !recoverySessionEstablished) {
            throw new Error('A new email OTP verification is required.');
        }

        const { error } = await supabase.auth.updateUser({
            password: newPassword.value
        });

        if (error) throw error;

        await writeAuthAudit(
            'password_changed',
            userId,
            {},
            {
                role: 'warehouse_officer',
                method: 'email_otp_recovery'
            }
        );

        recoverySessionEstablished = false;
    };

    const form = h(
        'form',
        { class: 'wo-settings-form', novalidate: '' },
        h(
            'div',
            { class: 'wo-settings-form-field' },
            h('label', { for: 'woNewPassword' }, 'New password'),
            newPassword
        ),
        strength,
        h(
            'div',
            { class: 'wo-settings-form-field' },
            h('label', { for: 'woConfirmPassword' }, 'Confirm new password'),
            confirmPassword
        ),
        h(
            'label',
            { for: 'woShowPasswords', class: 'wo-show-passwords' },
            showToggle,
            'Show passwords'
        ),
        otpBox,
        message,
        h('div', { class: 'wo-settings-actions' }, submit)
    );

    resend.addEventListener('click', async () => {
        if (submitting || resend.disabled) return;

        clearError();
        resend.disabled = true;

        try {
            await sendOtp();
            submit.textContent = buttonText();
        } catch (error) {
            console.error('Resend recovery OTP failed:', error);
            resend.disabled = false;
            showError(error?.message || 'Could not resend the verification code.');
        }
    });

    form.addEventListener('submit', async (event) => {
        event.preventDefault();

        if (submitting) return;

        clearError();

        if (newPassword.value.length < MIN_PASSWORD_LENGTH) {
            showError(`Password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
            return;
        }

        if (newPassword.value !== confirmPassword.value) {
            showError('Passwords do not match.');
            return;
        }

        submitting = true;
        submit.disabled = true;

        try {
            if (!otpSent) {
                submit.textContent = 'Sending OTP...';
                await sendOtp();
                return;
            }

            if (!verified) {
                submit.textContent = 'Verifying OTP...';
                await verifyRecoveryOtp();
                return;
            }

            submit.textContent = 'Updating password...';

            await updatePassword();

            form.reset();

            otpSent = false;
            verified = false;
            recoverySessionEstablished = false;

            otpInput.disabled = false;
            otpBox.hidden = true;
            resend.hidden = true;

            resetResend();
            strength.hidden = true;

            newPassword.type = 'password';
            confirmPassword.type = 'password';
            showToggle.checked = false;

            clearError();

            toast('Password updated successfully.');
        } catch (error) {
            console.error('Password recovery failed:', error);

            showError(
                error?.message ||
                'Could not complete password recovery. Please try again.'
            );
        } finally {
            submitting = false;
            submit.disabled = false;
            submit.textContent = buttonText();
        }
    });

    return h(
        'section',
        { class: 'wo-settings-panel' },
        panelHeader(
            'Security',
            'Change the password you use to sign in'
        ),
        form
    );
}

/* ---------- Sessions Panel ---------- */

function sessionsPanel(userId) {
    const message = h('p', { class: 'wo-settings-msg error' });
    message.hidden = true;

    const button = h(
        'button',
        { class: 'wo-button wo-button-secondary', type: 'button' },
        'Sign out other devices'
    );

    let resetTimer = null;

    button.addEventListener('click', async () => {
        if (button.dataset.confirm !== 'true') {
            button.dataset.confirm = 'true';
            button.textContent = 'Click again to confirm';

            resetTimer = setTimeout(() => {
                delete button.dataset.confirm;
                button.textContent = 'Sign out other devices';
                resetTimer = null;
            }, 4000);

            return;
        }

        clearTimeout(resetTimer);
        resetTimer = null;
        delete button.dataset.confirm;

        message.hidden = true;
        button.disabled = true;
        button.textContent = 'Signing out...';

        try {
            const { error } = await supabase.auth.signOut({
                scope: 'others'
            });

            if (error) throw error;

            await writeAuthAudit(
                'logout_others',
                userId,
                {},
                {
                    role: 'warehouse_officer',
                    scope: 'others'
                }
            );

            toast('Signed out of all other devices.');
        } catch (error) {
            console.error('Sign out of other devices failed:', error);

            message.textContent =
                error?.message ||
                'Could not sign out other devices. Please try again.';

            message.hidden = false;
        } finally {
            button.disabled = false;
            button.textContent = 'Sign out other devices';
        }
    });

    return h(
        'section',
        { class: 'wo-settings-panel' },
        panelHeader(
            'Sessions',
            'Sign out anywhere else your account is signed in'
        ),
        h(
            'div',
            { class: 'wo-settings-form' },
            message,
            h('div', { class: 'wo-settings-actions' }, button)
        )
    );
}

/* ---------- Page ---------- */

export async function render(root, ctx) {
    cleanup();

    const page = h('section', { class: 'wo-settings' });

    const heading = h(
        'div',
        { class: 'wo-page-heading' },
        h('h1', {}, 'Settings'),
        h('p', { class: 'muted' }, 'Manage your profile and how the dashboard looks.')
    );

    const holder = h('div');

    page.append(heading, holder);
    root.replaceChildren(page);

    const load = async () => {
        holder.replaceChildren(
            h('p', { class: 'muted' }, 'Loading settings...')
        );

        try {
            const account = await loadAccount();

            if (!account.user) {
                throw new Error('No authenticated user found.');
            }

            const name = ctx.staff?.full_name?.trim() || 'Warehouse Officer';
            const signedUrl = await getProfileImageUrl(account.avatarPath);

            updateTopbarAvatar(name, signedUrl);

            let profileAvatarElement = null;

            const modal = createChangeProfileModal(
                account.user,
                async ({ avatarPath, signedUrl: newUrl }) => {
                    const updatedAvatar = createProfileImage(name, newUrl);

                    updatedAvatar.addEventListener('click', () => {
                        modal.open();
                    });

                    updatedAvatar.addEventListener('keydown', (event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault();
                            modal.open();
                        }
                    });

                    if (profileAvatarElement) {
                        profileAvatarElement.replaceWith(updatedAvatar);
                        profileAvatarElement = updatedAvatar;
                    }

                    // Keep the dashboard context synchronized.
                    if (ctx.staff) {
                        ctx.staff.avatar_path = avatarPath;
                    }
                },
                signedUrl
            );

            const profile = profilePanel(
                ctx.staff,
                ctx.assignedFarm,
                account,
                signedUrl,
                modal.open
            );

            profileAvatarElement = profile.querySelector
                ? profile.querySelector('.wo-profile-avatar')
                : null;

            holder.replaceChildren(
                h(
                    'div',
                    { class: 'wo-settings-grid' },
                    profile,
                    h(
                        'div',
                        { class: 'wo-settings-stack' },
                        appearancePanel(),
                        securityPanel(account.email, account.userId),
                        sessionsPanel(account.userId)
                    )
                ),
                modal.element
            );

            activeProfileModalCleanup = modal.cleanup;

        } catch (error) {
            console.error('Failed to load settings:', error);

            holder.replaceChildren(
                h('p', { class: 'wo-settings-msg error' }, 'Could not load your settings.'),
                h(
                    'button',
                    {
                        class: 'wo-button wo-button-secondary',
                        type: 'button'
                    },
                    'Retry'
                )
            );

            const retryButton = holder.querySelector('button');
            retryButton?.addEventListener('click', load);
        }
    };

    await load();
}

/* ---------- Cleanup ---------- */

export function cleanup() {
    stopCooldownTimer();
    revokePreviewUrl();

    if (activeProfileModalCleanup) {
        activeProfileModalCleanup();
        activeProfileModalCleanup = null;
    }
}
