
import { supabase } from '../connection.js';
import { h, toast } from '../admin/ui.js';

const MIN_PASSWORD_LENGTH = 15;
const OTP_LENGTH = 6;
const OTP_COOLDOWN = 60;

let cooldownTimer = null;

const stopCooldownTimer = () => {
    clearInterval(cooldownTimer);
    cooldownTimer = null;
};

/* ---------- Data ---------- */

async function loadAccount() {
    const {
        data: { user },
        error
    } = await supabase.auth.getUser();

    if (error) throw error;

    return {
        userId: user?.id || null,
        email: user?.email || '',
        createdAt: user?.created_at || '',
        lastSignIn: user?.last_sign_in_at || ''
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

/* ---------- Panels ---------- */

function profilePanel(staff, farm, account) {
    const name = staff?.full_name?.trim() || 'Warehouse Officer';
    const isActive = Number(staff?.status_id) === 1;

    const copyEmail = account.email
        ? h(
            'button',
            {
                class: 'wo-button wo-button-secondary',
                type: 'button',
                onclick: async () => {
                    try {
                        await navigator.clipboard.writeText(account.email);
                        toast('Email copied.');
                    } catch (err) {
                        console.error('Copy failed:', err);
                        toast('Could not copy the email.');
                    }
                }
            },
            'Copy email'
        )
        : '';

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
            h('span', { class: 'wo-profile-avatar' }, initials(name)),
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
    const message = h("p", { class: "wo-settings-msg error" });
    message.hidden = true;

    const newPassword = h("input", {
        class: "wo-form-input",
        id: "woNewPassword",
        type: "password",
        autocomplete: "new-password",
        placeholder: `At least ${MIN_PASSWORD_LENGTH} characters`
    });

    const confirmPassword = h("input", {
        class: "wo-form-input",
        id: "woConfirmPassword",
        type: "password",
        autocomplete: "new-password",
        placeholder: "Re-enter the new password"
    });

    const submit = h(
        "button",
        { class: "wo-button", type: "submit" },
        "Send OTP"
    );

    const strengthFill = h("div", { class: "wo-strength-fill" });
    const strengthText = h("small", {});

    const strength = h(
        "div",
        { class: "wo-strength", "aria-live": "polite" },
        h("div", { class: "wo-strength-bar" }, strengthFill),
        strengthText
    );

    strength.hidden = true;

    newPassword.addEventListener("input", () => {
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

    const showToggle = h("input", {
        type: "checkbox",
        id: "woShowPasswords"
    });

    showToggle.addEventListener("change", () => {
        const type = showToggle.checked ? "text" : "password";

        newPassword.type = type;
        confirmPassword.type = type;
    });

    /* ---------- OTP State ---------- */

    let otpSent = false;
    let verified = false;
    let submitting = false;
    let recoverySessionEstablished = false;

    const otpInput = h("input", {
        class: "wo-form-input",
        id: "woOtp",
        type: "text",
        inputmode: "numeric",
        autocomplete: "one-time-code",
        maxlength: String(OTP_LENGTH),
        placeholder: `Enter your ${OTP_LENGTH}-digit verification code`
    });

    otpInput.addEventListener("input", () => {
        otpInput.value = otpInput.value
            .replace(/\D/g, "")
            .slice(0, OTP_LENGTH);
    });

    const resend = h(
        "button",
        {
            class: "wo-button wo-button-secondary",
            type: "button"
        },
        "Resend code"
    );

    const otpBox = h(
        "div",
        { class: "wo-settings-form-field" },
        h("label", { for: "woOtp" }, "Verification code (OTP)"),
        otpInput,
        resend
    );

    otpBox.hidden = true;
    resend.hidden = true;

    const buttonText = () => {
        if (!otpSent) return "Send OTP";
        if (!verified) return "Verify OTP";
        return "Change password";
    };

    /* ---------- Message Helper ---------- */

    const showError = (text) => {
        message.textContent = text;
        message.hidden = false;
    };

    const clearError = () => {
        message.textContent = "";
        message.hidden = true;
    };

    /* ---------- Cooldown ---------- */

    const resetResend = () => {
        stopCooldownTimer();

        resend.disabled = false;
        resend.textContent = "Resend code";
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

    /* ---------- Send Fresh Recovery OTP ---------- */

    const sendOtp = async () => {
        if (!email) {
            throw new Error("Your account email address is unavailable.");
        }

        // Invalidate every previous frontend verification.
        verified = false;
        recoverySessionEstablished = false;

        otpInput.value = "";
        otpInput.disabled = false;

        const { error } = await supabase.auth.resetPasswordForEmail(email);

        if (error) throw error;

        otpSent = true;

        otpBox.hidden = false;
        resend.hidden = false;

        startCooldown();

        toast("Verification code sent to your email.");
    };

    /* ---------- Verify Fresh Recovery OTP ---------- */

    const verifyRecoveryOtp = async () => {
        const code = otpInput.value.trim();

        if (!new RegExp(`^\\d{${OTP_LENGTH}}$`).test(code)) {
            throw new Error(
                `Enter the valid ${OTP_LENGTH}-digit verification code.`
            );
        }

        const { error } = await supabase.auth.verifyOtp({
            email,
            token: code,
            type: "recovery"
        });

        if (error) {
            console.error("Recovery OTP verification failed:", error);

            throw new Error(
                "Wrong or expired verification code. Please try again."
            );
        }

        verified = true;
        recoverySessionEstablished = true;
        otpInput.disabled = true;

        toast("Verification successful.");
    };

    /* ---------- Update Password ---------- */

    const updatePassword = async () => {
        if (!otpSent || !verified || !recoverySessionEstablished) {
            throw new Error("A new email OTP verification is required.");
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

    /* ---------- Form ---------- */

    const form = h(
        "form",
        { class: "wo-settings-form", novalidate: "" },

        h(
            "div",
            { class: "wo-settings-form-field" },
            h("label", { for: "woNewPassword" }, "New password"),
            newPassword
        ),

        strength,

        h(
            "div",
            { class: "wo-settings-form-field" },
            h("label", { for: "woConfirmPassword" }, "Confirm new password"),
            confirmPassword
        ),

        h(
            "label",
            { for: "woShowPasswords", class: "wo-show-passwords" },
            showToggle,
            "Show passwords"
        ),

        otpBox,

        message,

        h("div", { class: "wo-settings-actions" }, submit)
    );

    /* ---------- Resend OTP ---------- */

    resend.addEventListener("click", async () => {
        if (submitting || resend.disabled) return;

        clearError();

        resend.disabled = true;

        try {
            await sendOtp();
            submit.textContent = buttonText();
        } catch (error) {
            console.error("Resend recovery OTP failed:", error);

            resend.disabled = false;

            showError(
                error?.message || "Could not resend the verification code."
            );
        }
    });

    /* ---------- Submit ---------- */

    form.addEventListener("submit", async (event) => {
        event.preventDefault();

        if (submitting) return;

        clearError();

        if (newPassword.value.length < MIN_PASSWORD_LENGTH) {
            showError(
                `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`
            );
            return;
        }

        if (newPassword.value !== confirmPassword.value) {
            showError("Passwords do not match.");
            return;
        }

        submitting = true;
        submit.disabled = true;

        try {
            // STEP 1: Always send a fresh OTP first.
            if (!otpSent) {
                submit.textContent = "Sending OTP...";

                await sendOtp();

                return;
            }

            // STEP 2: Verify the fresh OTP.
            if (!verified) {
                submit.textContent = "Verifying OTP...";

                await verifyRecoveryOtp();

                return;
            }

            // STEP 3: Change password only after verification.
            submit.textContent = "Updating password...";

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

            newPassword.type = "password";
            confirmPassword.type = "password";

            showToggle.checked = false;

            clearError();

            toast("Password updated successfully.");

        } catch (error) {
            console.error("Password recovery failed:", error);

            showError(
                error?.message ||
                "Could not complete password recovery. Please try again."
            );

        } finally {
            submitting = false;
            submit.disabled = false;
            submit.textContent = buttonText();
        }
    });

    return h(
        "section",
        { class: "wo-settings-panel" },

        panelHeader(
            "Security",
            "Change the password you use to sign in"
        ),

        form
    );
}

/* ============================================================
   SESSIONS PANEL
   ============================================================ */

function sessionsPanel(userId) {
    const message = h("p", { class: "wo-settings-msg error" });
    message.hidden = true;

    const button = h(
        "button",
        { class: "wo-button wo-button-secondary", type: "button" },
        "Sign out other devices"
    );

    let resetTimer;

    button.addEventListener("click", async () => {
        if (button.dataset.confirm !== "true") {
            button.dataset.confirm = "true";
            button.textContent = "Click again to confirm";

            resetTimer = setTimeout(() => {
                delete button.dataset.confirm;
                button.textContent = "Sign out other devices";
            }, 4000);

            return;
        }

        clearTimeout(resetTimer);
        delete button.dataset.confirm;

        message.hidden = true;
        button.disabled = true;
        button.textContent = "Signing out...";

        try {
            const { error } = await supabase.auth.signOut({
                scope: "others"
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

            toast("Signed out of all other devices.");

        } catch (error) {
            console.error("Sign out of other devices failed:", error);

            message.textContent =
                error?.message ||
                "Could not sign out other devices. Please try again.";

            message.hidden = false;

        } finally {
            button.disabled = false;
            button.textContent = "Sign out other devices";
        }
    });

    return h(
        "section",
        { class: "wo-settings-panel" },

        panelHeader(
            "Sessions",
            "Sign out anywhere else your account is signed in"
        ),

        h(
            "div",
            { class: "wo-settings-form" },
            message,
            h("div", { class: "wo-settings-actions" }, button)
        )
    );
}

/* ---------- Page ---------- */

export async function render(root, ctx) {
    stopCooldownTimer();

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
        holder.replaceChildren(h('p', { class: 'muted' }, 'Loading settings...'));

        try {
            const account = await loadAccount();

            holder.replaceChildren(
                h(
                    'div',
                    { class: 'wo-settings-grid' },
                    profilePanel(ctx.staff, ctx.assignedFarm, account),
                    h(
                        'div',
                        { class: 'wo-settings-stack' },
                        appearancePanel(),
                        securityPanel(account.email, account.userId),
                        sessionsPanel(account.userId)
                    )
                )
            );
        } catch (err) {
            console.error('Failed to load settings:', err);

            holder.replaceChildren(
                h('p', { class: 'wo-settings-msg error' }, 'Could not load your settings.'),
                h(
                    'button',
                    {
                        class: 'wo-button wo-button-secondary',
                        type: 'button',
                        onclick: load
                    },
                    'Retry'
                )
            );
        }
    };

    await load();
}

export function cleanup() {
    stopCooldownTimer();
}
