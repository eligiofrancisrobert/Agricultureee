
import { supabase } from "../connection.js";
import { h } from "../admin/ui.js";
import { initAccountantPage, showToast } from "./main.js";

const MIN_PASSWORD_LENGTH = 15;
const OTP_LENGTH = 6;
const OTP_COOLDOWN = 60;

/* ============================================================
   TANIKALA - ACCOUNTANT SETTINGS
   ============================================================ */

/* ---------- Data ---------- */

function loadAccount(user) {
    return {
        email: user?.email || "",
        createdAt: user?.created_at || "",
        lastSignIn: user?.last_sign_in_at || ""
    };
}

/* ---------- Helpers ---------- */

const initials = name =>
    (name || "AC")
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map(part => part[0].toUpperCase())
        .join("");

const formatDay = value => {
    const date = new Date(value);

    return value && !Number.isNaN(date.getTime())
        ? date.toLocaleDateString("en-PH", {
            year: "numeric",
            month: "short",
            day: "numeric"
        })
        : "Not available";
};

const formatDateTime = value => {
    const date = new Date(value);

    return value && !Number.isNaN(date.getTime())
        ? date.toLocaleString("en-PH", {
            year: "numeric",
            month: "short",
            day: "numeric",
            hour: "numeric",
            minute: "2-digit"
        })
        : "Not available";
};

function passwordStrength(password) {
    const points = [
        password.length >= MIN_PASSWORD_LENGTH,
        password.length >= 20,
        /[a-z]/.test(password) && /[A-Z]/.test(password),
        /\d/.test(password),
        /[^A-Za-z0-9]/.test(password)
    ].filter(Boolean).length;

    if (points <= 1) {
        return { label: "Weak", color: "var(--error)", percent: 25 };
    }

    if (points <= 3) {
        return { label: "Fair", color: "var(--warning)", percent: 55 };
    }

    if (points === 4) {
        return { label: "Good", color: "var(--success)", percent: 80 };
    }

    return { label: "Strong", color: "var(--success)", percent: 100 };
}

const field = (label, value) =>
    h(
        "div",
        { class: "acc-settings-field" },
        h("small", {}, label),
        h("b", {}, value || "Not set")
    );

const panelHeader = (title, subtitle, extra = "") =>
    h(
        "div",
        { class: "acc-settings-panel-header" },
        h(
            "div",
            {},
            h("h3", {}, title),
            h("p", {}, subtitle)
        ),
        extra
    );

/* ---------- Authentication Audit ---------- */

async function writeAccountantAuthAudit(action, newData = {}) {
    try {
        const { data: userResult, error: userError } =
            await supabase.auth.getUser();

        if (userError) throw userError;

        const authenticatedUser = userResult?.user;

        if (!authenticatedUser?.id) {
            throw new Error("Authenticated user could not be identified.");
        }

        const { data, error } = await supabase.rpc(
            "accountant_write_auth_audit",
            {
                p_action: action,
                p_target_user_id: authenticatedUser.id,
                p_old_data: {},
                p_new_data: {
                    ...newData,
                    recorded_at: new Date().toISOString()
                }
            }
        );

        if (error) {
            console.error("Accountant auth audit RPC failed:", {
                action,
                message: error.message,
                details: error.details,
                hint: error.hint,
                code: error.code
            });

            return {
                success: false,
                error
            };
        }

        console.info("Accountant auth audit recorded:", {
            action,
            auditId: data
        });

        return {
            success: true,
            auditId: data
        };

    } catch (error) {
        console.error("Accountant auth audit exception:", {
            action,
            message: error?.message,
            details: error?.details,
            hint: error?.hint,
            code: error?.code,
            error
        });

        return {
            success: false,
            error
        };
    }
}

/* ============================================================
   PROFILE PANEL
   ============================================================ */

function profilePanel(user, profile, account) {
    const name =
        user?.user_metadata?.full_name ||
        user?.user_metadata?.fullName ||
        user?.email?.split("@")[0] ||
        "Accountant";

    const status = String(profile?.status || "unknown");

    const isActive = ["active", "approved"].includes(
        status.toLowerCase()
    );

    const copyEmail = account.email
        ? h(
            "button",
            {
                class: "acc-button acc-button-secondary",
                type: "button",
                onclick: async () => {
                    try {
                        await navigator.clipboard.writeText(account.email);
                        showToast("Email copied.");
                    } catch (error) {
                        console.error("Copy failed:", error);
                        showToast("Could not copy the email.", "error");
                    }
                }
            },
            "Copy email"
        )
        : "";

    return h(
        "section",
        { class: "acc-settings-panel" },

        panelHeader(
            "Profile",
            "Your account details",
            h("span", { class: "acc-pill" }, "Accountant")
        ),

        h(
            "div",
            { class: "acc-profile-head" },

            h("span", { class: "acc-profile-avatar" }, initials(name)),

            h(
                "div",
                { class: "acc-profile-main" },
                h("b", {}, name),
                h("small", {}, account.email || "No email on file")
            ),

            copyEmail
        ),

        h(
            "div",
            { class: "acc-settings-fields" },
            field("Full name", name),
            field("Email", account.email),
            field("Role", "Accountant"),
            field("Account ID", user?.id),
            field("Account status", isActive ? "Active" : status),
            field("Member since", formatDay(account.createdAt)),
            field("Last sign-in", formatDateTime(account.lastSignIn))
        )
    );
}

/* ============================================================
   APPEARANCE PANEL
   ============================================================ */

function appearancePanel() {
    const html = document.documentElement;

    const toggle = h("input", {
        type: "checkbox",
        "aria-label": "Dark mode"
    });

    toggle.checked = html.dataset.theme === "dark";

    toggle.addEventListener("change", () => {
        const next = toggle.checked ? "dark" : "light";

        html.dataset.theme = next;

        try {
            localStorage.setItem("theme", next);
        } catch (error) {
            console.warn("Unable to save theme preference:", error);
        }
    });

    return h(
        "section",
        { class: "acc-settings-panel" },

        panelHeader(
            "Appearance",
            "Choose how the dashboard looks"
        ),

        h(
            "ul",
            { class: "acc-settings-list" },

            h(
                "li",
                {},
                h(
                    "div",
                    {},
                    h("p", {}, "Dark mode"),
                    h(
                        "small",
                        {},
                        "Use a darker theme that is easier on the eyes."
                    )
                ),
                h(
                    "label",
                    { class: "acc-switch" },
                    toggle,
                    h("span")
                )
            )
        )
    );
}

/* ============================================================
   SECURITY PANEL
   OTP-BASED PASSWORD RECOVERY + AUDIT LOG
   ============================================================ */

function securityPanel(email, userId) {
    const message = h("p", { class: "acc-settings-msg error" });
    message.hidden = true;

    const newPassword = h("input", {
        class: "acc-form-input",
        id: "accNewPassword",
        type: "password",
        autocomplete: "new-password",
        placeholder: `At least ${MIN_PASSWORD_LENGTH} characters`
    });

    const confirmPassword = h("input", {
        class: "acc-form-input",
        id: "accConfirmPassword",
        type: "password",
        autocomplete: "new-password",
        placeholder: "Re-enter the new password"
    });

    const submit = h(
        "button",
        { class: "acc-button", type: "submit" },
        "Send OTP"
    );

    const strengthFill = h("div", { class: "acc-strength-fill" });
    const strengthText = h("small", {});

    const strength = h(
        "div",
        { class: "acc-strength", "aria-live": "polite" },
        h("div", { class: "acc-strength-bar" }, strengthFill),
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
        id: "accShowPasswords"
    });

    showToggle.addEventListener("change", () => {
        const type = showToggle.checked ? "text" : "password";

        newPassword.type = type;
        confirmPassword.type = type;
    });

    /* ---------- OTP State ---------- */

    let otpSent = false;
    let verified = false;
    let cooldown = null;
    let submitting = false;

    const otpInput = h("input", {
        class: "acc-form-input",
        id: "accOtp",
        type: "text",
        inputmode: "numeric",
        autocomplete: "one-time-code",
        maxlength: String(OTP_LENGTH),
        placeholder: "Enter your 6-digit verification code"
    });

    otpInput.addEventListener("input", () => {
        otpInput.value = otpInput.value
            .replace(/\D/g, "")
            .slice(0, OTP_LENGTH);

        verified = false;
    });

    const resend = h(
        "button",
        {
            class: "acc-button acc-button-secondary",
            type: "button"
        },
        "Resend code"
    );

    const otpBox = h(
        "div",
        { class: "acc-settings-form-field" },
        h("label", { for: "accOtp" }, "Verification code (OTP)"),
        otpInput,
        resend
    );

    otpBox.hidden = true;
    resend.hidden = true;

    const buttonText = () => {
        if (!otpSent) return "Send OTP";
        if (verified) return "Change password";
        return "Verify and change password";
    };

    const showError = text => {
        message.textContent = text;
        message.hidden = false;
    };

    const clearError = () => {
        message.textContent = "";
        message.hidden = true;
    };

    /* ---------- Cooldown ---------- */

    const startCooldown = () => {
        let seconds = OTP_COOLDOWN;

        clearInterval(cooldown);

        resend.disabled = true;
        resend.textContent = `Resend code (${seconds}s)`;

        cooldown = setInterval(() => {
            seconds -= 1;
            resend.textContent = `Resend code (${seconds}s)`;

            if (seconds <= 0) {
                clearInterval(cooldown);
                cooldown = null;

                resend.disabled = false;
                resend.textContent = "Resend code";
            }
        }, 1000);
    };

    /* ---------- Send Recovery OTP ---------- */

    const sendOtp = async () => {
        if (!email) {
            throw new Error("Your account email address is unavailable.");
        }

        const { error } = await supabase.auth.resetPasswordForEmail(email);

        if (error) throw error;

        otpSent = true;
        verified = false;

        otpBox.hidden = false;
        resend.hidden = false;
        otpInput.value = "";

        startCooldown();

        showToast("Verification code sent to your email.");
    };

    /* ---------- Verify Recovery OTP ---------- */

    const verifyRecoveryOtp = async () => {
        const code = otpInput.value.trim();

        if (!new RegExp(`^\\d{${OTP_LENGTH}}$`).test(code)) {
            throw new Error("Enter the valid 6-digit verification code.");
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

        showToast("Verification successful.");
    };

    /* ---------- Audit Password Change ---------- */

    const recordPasswordChange = async () => {
        return await writeAccountantAuthAudit("password_changed", {
            role: "accountant",
            method: "email_recovery_otp"
        });
    };

    /* ---------- Update Password ---------- */

    const updatePassword = async () => {
        if (!verified) {
            throw new Error("Please verify your email code first.");
        }

        if (!userId) {
            throw new Error("Account ID is unavailable. Please refresh the page.");
        }

        const { data: userResult, error: userError } =
            await supabase.auth.getUser();

        if (userError) throw userError;

        if (!userResult?.user?.id) {
            throw new Error("Your authenticated account could not be verified.");
        }

        if (userResult.user.id !== userId) {
            throw new Error(
                "The authenticated account does not match the Accountant account. Please refresh and try again."
            );
        }

        const { error } = await supabase.auth.updateUser({
            password: newPassword.value
        });

        if (error) throw error;

        // Password change succeeds independently of audit logging.
        const auditResult = await recordPasswordChange();

        return {
            auditRecorded: auditResult.success,
            auditError: auditResult.error || null
        };
    };

    /* ---------- Form ---------- */

    const form = h(
        "form",
        { class: "acc-settings-form", novalidate: "" },

        h(
            "div",
            { class: "acc-settings-form-field" },
            h("label", { for: "accNewPassword" }, "New password"),
            newPassword
        ),

        strength,

        h(
            "div",
            { class: "acc-settings-form-field" },
            h("label", { for: "accConfirmPassword" }, "Confirm new password"),
            confirmPassword
        ),

        h(
            "label",
            { for: "accShowPasswords", class: "acc-show-passwords" },
            showToggle,
            "Show passwords"
        ),

        otpBox,
        message,
        h("div", { class: "acc-settings-actions" }, submit)
    );

    /* ---------- Resend OTP ---------- */

    resend.addEventListener("click", async () => {
        if (submitting || resend.disabled) return;

        clearError();
        resend.disabled = true;

        try {
            await sendOtp();
        } catch (error) {
            console.error("Resend recovery OTP failed:", error);

            resend.disabled = false;

            showError(
                error?.message || "Could not resend the verification code."
            );
        }
    });

    /* ---------- Submit ---------- */

    form.addEventListener("submit", async event => {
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
            if (!otpSent) {
                submit.textContent = "Sending OTP...";
                await sendOtp();
                return;
            }

            if (!verified) {
                submit.textContent = "Verifying...";
                await verifyRecoveryOtp();
            }

            submit.textContent = "Updating password...";

            const result = await updatePassword();

            form.reset();

            otpSent = false;
            verified = false;

            otpBox.hidden = true;
            resend.hidden = true;

            clearInterval(cooldown);
            cooldown = null;

            resend.disabled = false;
            resend.textContent = "Resend code";

            strength.hidden = true;

            newPassword.type = "password";
            confirmPassword.type = "password";
            showToggle.checked = false;

            clearError();

            if (result.auditRecorded) {
                showToast("Password updated and recorded in audit logs.");
            } else {
                console.error(
                    "Password changed, but audit logging failed:",
                    result.auditError
                );

                showToast(
                    "Password updated, but audit logging failed. Check the browser console.",
                    "error"
                );
            }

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
        { class: "acc-settings-panel" },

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
    const message = h("p", { class: "acc-settings-msg error" });
    message.hidden = true;

    const button = h(
        "button",
        {
            class: "acc-button acc-button-secondary",
            type: "button"
        },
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
            if (!userId) {
                throw new Error("Account ID is unavailable.");
            }

            const auditResult = await writeAccountantAuthAudit(
                "logout_others",
                {
                    role: "accountant",
                    logout_type: "other_devices"
                }
            );

            const { error } = await supabase.auth.signOut({
                scope: "others"
            });

            if (error) throw error;

            if (!auditResult.success) {
                showToast(
                    "Other devices signed out, but audit logging failed.",
                    "error"
                );
            } else {
                showToast("Signed out of all other devices.");
            }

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
        { class: "acc-settings-panel" },

        panelHeader(
            "Sessions",
            "Sign out anywhere else your account is signed in"
        ),

        h(
            "div",
            { class: "acc-settings-form" },
            message,
            h("div", { class: "acc-settings-actions" }, button)
        )
    );
}

/* ============================================================
   PAGE RENDER
   ============================================================ */

export async function render(root, ctx) {
    if (!root || !ctx?.user || !ctx?.profile) {
        throw new Error(
            "Settings requires an authenticated Accountant context."
        );
    }

    const page = h("section", { class: "acc-settings" });

    const heading = h(
        "div",
        { class: "acc-page-heading" },
        h("h1", {}, "Settings"),
        h(
            "p",
            { class: "muted" },
            "Manage your profile and how the dashboard looks."
        )
    );

    const holder = h("div");

    page.append(heading, holder);
    root.replaceChildren(page);

    const account = loadAccount(ctx.user);

    holder.replaceChildren(
        h(
            "div",
            { class: "acc-settings-grid" },

            profilePanel(ctx.user, ctx.profile, account),

            h(
                "div",
                { class: "acc-settings-stack" },
                appearancePanel(),
                securityPanel(ctx.user.email, ctx.user.id),
                sessionsPanel(ctx.user.id)
            )
        )
    );
}

/* ============================================================
   INITIALIZATION
   ============================================================ */

async function initializeSettings() {
    const root = document.getElementById("settingsRoot");

    if (!root) {
        console.error(
            "Accountant Settings: #settingsRoot was not found."
        );
        return;
    }

    try {
        const context = await initAccountantPage();

        if (!context) return;

        await render(root, context);

    } catch (error) {
        console.error(
            "Accountant Settings initialization failed:",
            error
        );

        root.replaceChildren(
            h(
                "section",
                { class: "acc-settings" },
                h("h1", {}, "Settings"),
                h(
                    "p",
                    { class: "acc-settings-msg error" },
                    "Unable to load your settings. Please refresh the page or log in again."
                )
            )
        );
    }
}

initializeSettings();

export function cleanup() {}
