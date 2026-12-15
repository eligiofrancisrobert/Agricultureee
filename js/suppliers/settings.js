
import { supabase } from "../connection.js";
import { h, toast } from "../admin/ui.js";

const MIN_PASSWORD_LENGTH = 15;
const OTP_LENGTH = 6;
const OTP_COOLDOWN = 60;
const SUPPLIER_ROLE = "supplier";

const PROFILE_BUCKET = "change-profile";
const PROFILE_MAX_SIZE = 3 * 1024 * 1024;
const PROFILE_SIGNED_URL_TTL = 3600;

const PROFILE_ALLOWED_TYPES = [
    "image/jpeg",
    "image/png",
    "image/webp"
];

let cooldownTimer = null;
let activeObjectUrl = null;
let activeProfileModalCleanup = null;

const stopCooldownTimer = () => {
    if (cooldownTimer) {
        clearInterval(cooldownTimer);
        cooldownTimer = null;
    }
};

const revokePreviewUrl = () => {
    if (activeObjectUrl) {
        URL.revokeObjectURL(activeObjectUrl);
        activeObjectUrl = null;
    }
};

/* ============================================================
   AUTH AUDIT
   ============================================================ */

async function writeAuthAudit(action, targetUserId, oldData = {}, newData = {}) {
    if (!targetUserId) {
        console.warn("Supplier auth audit skipped: missing user ID.");
        return;
    }

    try {
        const { error } = await supabase.rpc("write_auth_audit", {
            p_action: action,
            p_target_user_id: targetUserId,
            p_old_data: oldData,
            p_new_data: newData
        });

        if (error) {
            console.error("Supplier auth audit failed:", {
                action,
                error
            });
        }
    } catch (error) {
        console.error("Supplier auth audit exception:", error);
    }
}

/* ============================================================
   HELPERS
   ============================================================ */

const initials = name =>
    (name || "SP")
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

function getSupplierName(user) {
    return (
        user?.user_metadata?.full_name ||
        user?.user_metadata?.fullName ||
        user?.user_metadata?.company_name ||
        user?.email?.split("@")[0] ||
        "Supplier"
    );
}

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
        { class: "sup-settings-field" },
        h("small", {}, label),
        h("b", {}, value || "Not set")
    );

const panelHeader = (title, subtitle, extra = "") =>
    h(
        "div",
        { class: "sup-settings-panel-header" },
        h(
            "div",
            {},
            h("h3", {}, title),
            h("p", {}, subtitle)
        ),
        extra
    );

/* ============================================================
   PROFILE IMAGE
   ============================================================ */

async function getProfileImageUrl(avatarPath) {
    if (!avatarPath) return null;

    try {
        const { data, error } = await supabase.storage
            .from(PROFILE_BUCKET)
            .createSignedUrl(avatarPath, PROFILE_SIGNED_URL_TTL);

        if (error) {
            console.error("Failed to load supplier profile image:", error);
            return null;
        }

        return data?.signedUrl || null;

    } catch (error) {
        console.error("Supplier profile image error:", error);
        return null;
    }
}

function createProfileImage(name, signedUrl, className = "sup-profile-avatar") {
    const avatar = h(
        "span",
        {
            class: className,
            role: "button",
            tabindex: "0",
            title: "Change profile picture",
            "aria-label": "Change profile picture"
        },
        initials(name)
    );

    avatar.style.cursor = "pointer";

    if (signedUrl) {
        const image = document.createElement("img");

        image.src = signedUrl;
        image.alt = "Profile picture";
        image.loading = "eager";
        image.decoding = "async";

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

        image.addEventListener("error", () => {
            image.remove();
            avatar.textContent = initials(name);
        }, { once: true });

        avatar.style.position = "relative";
        avatar.style.overflow = "hidden";
        avatar.append(image);
    }

    return avatar;
}

function updateSupplierTopbarAvatar(name, signedUrl) {
    const avatar = document.getElementById("supplierAvatar");

    if (!avatar) return;

    avatar.replaceChildren(document.createTextNode(initials(name)));

    avatar.setAttribute("aria-label", "Open Settings");
    avatar.setAttribute("title", "Settings");

    if (!signedUrl) return;

    const image = document.createElement("img");

    image.src = signedUrl;
    image.alt = "Profile picture";
    image.loading = "eager";
    image.decoding = "async";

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

    image.addEventListener("error", () => {
        image.remove();
        avatar.textContent = initials(name);
    }, { once: true });

    avatar.style.position = "relative";
    avatar.style.overflow = "hidden";
    avatar.append(image);
}

/* ============================================================
   CHANGE PROFILE MODAL
   CURRENT AVATAR PREVIEW + NEW IMAGE PREVIEW
   ============================================================ */

function createChangeProfileModal(user, initialSignedUrl, onSuccess) {
    let selectedFile = null;
    let uploading = false;
    let currentSignedUrl = initialSignedUrl || null;

    const name = getSupplierName(user);

    const modal = h("div", { class: "sup-profile-modal" });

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
        "div",
        {
            class: "sup-profile-modal-dialog",
            role: "dialog",
            "aria-modal": "true",
            "aria-labelledby": "supProfileModalTitle"
        }
    );

    dialog.style.cssText = `
        width: 100%;
        max-width: 440px;
        padding: 26px;
        border-radius: 18px;
        background: var(--surface-card, var(--card-bg, #ffffff));
        color: var(--primary-text, var(--text-color, #222));
        box-shadow: 0 20px 60px rgba(0,0,0,.25);
    `;

    const preview = h(
        "div",
        { class: "sup-profile-upload-preview" },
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
        border: 3px solid var(--primary-color, #39834a);
        background: var(--surface-color, #eee);
        font-size: 34px;
        font-weight: 600;
    `;

    const previewImage = document.createElement("img");

    previewImage.alt = "Profile picture preview";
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

    preview.append(previewImage);

    // Display the existing avatar immediately.
    if (currentSignedUrl) {
        previewImage.src = currentSignedUrl;
        previewImage.hidden = false;
    }

    const fileInput = h("input", {
        type: "file",
        accept: "image/jpeg,image/png,image/webp",
        class: "sup-form-input"
    });

    const fileInfo = h(
        "small",
        { class: "muted" },
        "JPG, PNG, or WEBP. Maximum file size: 3 MB."
    );

    const message = h("p", { class: "sup-settings-msg error" });
    message.hidden = true;

    const saveButton = h(
        "button",
        { class: "sup-button", type: "button" },
        "Save profile picture"
    );

    const cancelButton = h(
        "button",
        { class: "sup-button sup-button-secondary", type: "button" },
        "Cancel"
    );

    const closeButton = h(
        "button",
        {
            class: "sup-button sup-button-secondary",
            type: "button",
            "aria-label": "Close"
        },
        "×"
    );

    const showMessage = text => {
        message.textContent = text;
        message.hidden = false;
    };

    const clearMessage = () => {
        message.textContent = "";
        message.hidden = true;
    };

    const restoreCurrentAvatar = () => {
        revokePreviewUrl();

        if (currentSignedUrl) {
            previewImage.src = currentSignedUrl;
            previewImage.hidden = false;
        } else {
            previewImage.removeAttribute("src");
            previewImage.hidden = true;
        }
    };

    const closeModal = (force = false) => {
        if (uploading && !force) return;

        modal.hidden = true;
        modal.style.display = "none";

        fileInput.value = "";
        selectedFile = null;

        restoreCurrentAvatar();

        clearMessage();

        fileInfo.textContent =
            "JPG, PNG, or WEBP. Maximum file size: 3 MB.";
    };

    const openModal = () => {
        if (uploading) return;

        clearMessage();

        fileInput.value = "";
        selectedFile = null;

        // Always restore the latest saved avatar when opening.
        restoreCurrentAvatar();

        fileInfo.textContent =
            "JPG, PNG, or WEBP. Maximum file size: 3 MB.";

        modal.hidden = false;
        modal.style.display = "flex";

        closeButton.focus();
    };

    fileInput.addEventListener("change", () => {
        clearMessage();

        const file = fileInput.files?.[0];

        if (!file) {
            selectedFile = null;
            restoreCurrentAvatar();
            return;
        }

        if (!PROFILE_ALLOWED_TYPES.includes(file.type)) {
            fileInput.value = "";
            selectedFile = null;

            restoreCurrentAvatar();

            showMessage(
                "Invalid image format. Please select a JPG, PNG, or WEBP image."
            );

            return;
        }

        if (file.size > PROFILE_MAX_SIZE) {
            fileInput.value = "";
            selectedFile = null;

            restoreCurrentAvatar();

            showMessage("Image must not exceed 3 MB.");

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

    cancelButton.addEventListener("click", () => closeModal());
    closeButton.addEventListener("click", () => closeModal());

    modal.addEventListener("click", event => {
        if (event.target === modal) {
            closeModal();
        }
    });

    const keydownHandler = event => {
        if (event.key === "Escape" && !modal.hidden) {
            closeModal();
        }
    };

    document.addEventListener("keydown", keydownHandler);

    saveButton.addEventListener("click", async () => {
        if (uploading) return;

        clearMessage();

        if (!selectedFile) {
            showMessage("Please select a profile picture first.");
            return;
        }

        if (!user?.id) {
            showMessage("Unable to identify your account. Please log in again.");
            return;
        }

        uploading = true;

        saveButton.disabled = true;
        cancelButton.disabled = true;
        closeButton.disabled = true;
        fileInput.disabled = true;

        saveButton.textContent = "Uploading...";

        let uploadedPath = null;

        try {
            const extension = selectedFile.type === "image/jpeg"
                ? "jpg"
                : selectedFile.type === "image/png"
                    ? "png"
                    : "webp";

            uploadedPath =
                `${user.id}/profile-${Date.now()}.${extension}`;

            const { error: uploadError } = await supabase.storage
                .from(PROFILE_BUCKET)
                .upload(uploadedPath, selectedFile, {
                    cacheControl: "3600",
                    contentType: selectedFile.type,
                    upsert: false
                });

            if (uploadError) throw uploadError;

            saveButton.textContent = "Saving profile...";

            const { data: updateData, error: metadataError } =
                await supabase.auth.updateUser({
                    data: {
                        avatar_path: uploadedPath
                    }
                });

            if (metadataError) {
                await supabase.storage
                    .from(PROFILE_BUCKET)
                    .remove([uploadedPath]);

                throw metadataError;
            }

            user.user_metadata = {
                ...user.user_metadata,
                ...(updateData?.user?.user_metadata || {}),
                avatar_path: uploadedPath
            };

            const signedUrl = await getProfileImageUrl(uploadedPath);

            // Update the modal's current avatar.
            currentSignedUrl = signedUrl;

            if (signedUrl) {
                previewImage.src = signedUrl;
                previewImage.hidden = false;
            } else {
                previewImage.removeAttribute("src");
                previewImage.hidden = true;
            }

            // Update the topbar and profile panel.
            updateSupplierTopbarAvatar(name, signedUrl);

            await onSuccess?.({
                avatarPath: uploadedPath,
                signedUrl
            });

            // Remove the previous image only after the new image is saved.
            const oldPath = initialAvatarPath;

            if (oldPath && oldPath !== uploadedPath) {
                const { error: removeError } = await supabase.storage
                    .from(PROFILE_BUCKET)
                    .remove([oldPath]);

                if (removeError) {
                    console.warn(
                        "Previous supplier profile image could not be removed:",
                        removeError
                    );
                }
            }

            closeModal(true);

            toast("Profile picture updated successfully.");

        } catch (error) {
            console.error("Supplier profile upload failed:", error);

            showMessage(
                error?.message ||
                "Unable to update your profile picture. Please try again."
            );

        } finally {
            uploading = false;

            saveButton.disabled = false;
            cancelButton.disabled = false;
            closeButton.disabled = false;
            fileInput.disabled = false;

            saveButton.textContent = "Save profile picture";
        }
    });

    dialog.append(
        h(
            "div",
            {
                class: "sup-profile-modal-header",
                style: "display:flex;align-items:center;justify-content:space-between;gap:12px;"
            },
            h("h3", { id: "supProfileModalTitle" }, "Change Profile Picture"),
            closeButton
        ),

        preview,

        h(
            "div",
            { class: "sup-settings-form-field" },
            h("label", {}, "Choose a profile picture"),
            fileInput,
            fileInfo
        ),

        message,

        h(
            "div",
            {
                class: "sup-settings-actions",
                style: "display:flex;justify-content:flex-end;gap:10px;margin-top:20px;"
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
            document.removeEventListener("keydown", keydownHandler);
            closeModal(true);
            revokePreviewUrl();
            modal.remove();
        }
    };
}

/* ============================================================
   PROFILE PANEL
   ============================================================ */

function profilePanel(user, signedUrl, openChangeProfile) {
    const email = user?.email || "";
    const name = getSupplierName(user);

    const avatar = createProfileImage(
        name,
        signedUrl,
        "sup-profile-avatar"
    );

    const handleAvatarActivation = event => {
        if (
            event.type === "click" ||
            event.key === "Enter" ||
            event.key === " "
        ) {
            if (event.type === "keydown") {
                event.preventDefault();
            }

            openChangeProfile();
        }
    };

    avatar.addEventListener("click", handleAvatarActivation);
    avatar.addEventListener("keydown", handleAvatarActivation);

    const copyEmail = email
        ? h(
            "button",
            {
                class: "sup-button sup-button-secondary",
                type: "button"
            },
            "Copy email"
        )
        : "";

    if (email) {
        copyEmail.addEventListener("click", async () => {
            try {
                await navigator.clipboard.writeText(email);
                toast("Email copied.");
            } catch (error) {
                console.error("Copy failed:", error);
                toast("Could not copy the email.");
            }
        });
    }

    return h(
        "section",
        { class: "sup-settings-panel" },

        panelHeader(
            "Profile",
            "Your account details",
            h("span", { class: "sup-pill" }, "Supplier")
        ),

        h(
            "div",
            { class: "sup-profile-head" },

            avatar,

            h(
                "div",
                { class: "sup-profile-main" },
                h("b", {}, name),
                h("small", {}, email || "No email on file")
            ),

            copyEmail
        ),

        h(
            "div",
            { class: "sup-settings-fields" },

            field("Name", name),
            field("Email", email),
            field("Role", "Supplier"),
            field("Account ID", user?.id),
            field("Member since", formatDay(user?.created_at)),
            field("Last sign-in", formatDateTime(user?.last_sign_in_at))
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

    let savedTheme = html.dataset.theme;

    if (!savedTheme) {
        try {
            savedTheme =
                localStorage.getItem("tanikala-theme") ||
                localStorage.getItem("theme");
        } catch (error) {
            console.warn("Unable to read theme preference:", error);
        }
    }

    toggle.checked = savedTheme === "dark";

    toggle.addEventListener("change", () => {
        const next = toggle.checked ? "dark" : "light";

        html.dataset.theme = next;

        try {
            localStorage.setItem("tanikala-theme", next);
            localStorage.setItem("theme", next);
        } catch (error) {
            console.warn("Unable to save theme preference:", error);
        }

        const icon = document.querySelector("#themeToggle i");

        if (icon) {
            icon.className =
                next === "dark"
                    ? "fa-solid fa-sun"
                    : "fa-solid fa-moon";
        }
    });

    return h(
        "section",
        { class: "sup-settings-panel" },

        panelHeader(
            "Appearance",
            "Choose how the Supplier Portal looks"
        ),

        h(
            "ul",
            { class: "sup-settings-list" },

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
                    { class: "sup-switch" },
                    toggle,
                    h("span")
                )
            )
        )
    );
}

/* ============================================================
   SECURITY PANEL
   ============================================================ */

function securityPanel(user) {
    const email = user?.email || "";
    const userId = user?.id || "";

    const message = h("p", { class: "sup-settings-msg error" });
    message.hidden = true;

    const newPassword = h("input", {
        class: "sup-form-input",
        id: "supNewPassword",
        type: "password",
        autocomplete: "new-password",
        placeholder: `At least ${MIN_PASSWORD_LENGTH} characters`
    });

    const confirmPassword = h("input", {
        class: "sup-form-input",
        id: "supConfirmPassword",
        type: "password",
        autocomplete: "new-password",
        placeholder: "Re-enter the new password"
    });

    const submit = h(
        "button",
        { class: "sup-button", type: "submit" },
        "Send OTP"
    );

    const strengthFill = h("div", { class: "sup-strength-fill" });
    const strengthText = h("small", {});

    const strength = h(
        "div",
        { class: "sup-strength", "aria-live": "polite" },
        h("div", { class: "sup-strength-bar" }, strengthFill),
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
        id: "supShowPasswords"
    });

    showToggle.addEventListener("change", () => {
        const type = showToggle.checked ? "text" : "password";

        newPassword.type = type;
        confirmPassword.type = type;
    });

    let otpSent = false;
    let verified = false;
    let submitting = false;

    const otpInput = h("input", {
        class: "sup-form-input",
        id: "supOtp",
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
            class: "sup-button sup-button-secondary",
            type: "button"
        },
        "Resend code"
    );

    const otpBox = h(
        "div",
        { class: "sup-settings-form-field" },
        h("label", { for: "supOtp" }, "Verification code (OTP)"),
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
        otpInput.disabled = false;

        startCooldown();

        toast("Verification code sent to your email.");
    };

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
        otpInput.disabled = true;

        toast("Verification successful.");
    };

    const updatePassword = async () => {
        if (!verified) {
            throw new Error("Please verify your email code first.");
        }

        const { error } = await supabase.auth.updateUser({
            password: newPassword.value
        });

        if (error) throw error;

        await writeAuthAudit(
            "password_changed",
            userId,
            {},
            {
                role: SUPPLIER_ROLE,
                method: "email_otp_recovery"
            }
        );
    };

    const form = h(
        "form",
        { class: "sup-settings-form", novalidate: "" },

        h(
            "div",
            { class: "sup-settings-form-field" },
            h("label", { for: "supNewPassword" }, "New password"),
            newPassword
        ),

        strength,

        h(
            "div",
            { class: "sup-settings-form-field" },
            h("label", { for: "supConfirmPassword" }, "Confirm new password"),
            confirmPassword
        ),

        h(
            "label",
            { for: "supShowPasswords", class: "sup-show-passwords" },
            showToggle,
            "Show passwords"
        ),

        otpBox,
        message,
        h("div", { class: "sup-settings-actions" }, submit)
    );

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

            await updatePassword();

            form.reset();

            otpSent = false;
            verified = false;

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
        { class: "sup-settings-panel" },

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

function sessionsPanel(user) {
    const userId = user?.id || "";

    const message = h("p", { class: "sup-settings-msg error" });
    message.hidden = true;

    const button = h(
        "button",
        { class: "sup-button sup-button-secondary", type: "button" },
        "Sign out other devices"
    );

    let resetTimer = null;

    button.addEventListener("click", async () => {
        if (button.dataset.confirm !== "true") {
            button.dataset.confirm = "true";
            button.textContent = "Click again to confirm";

            resetTimer = setTimeout(() => {
                delete button.dataset.confirm;
                button.textContent = "Sign out other devices";
                resetTimer = null;
            }, 4000);

            return;
        }

        if (resetTimer) {
            clearTimeout(resetTimer);
            resetTimer = null;
        }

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
                "logout_others",
                userId,
                {},
                {
                    role: SUPPLIER_ROLE,
                    scope: "others"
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
        { class: "sup-settings-panel" },

        panelHeader(
            "Sessions",
            "Sign out anywhere else your account is signed in"
        ),

        h(
            "div",
            { class: "sup-settings-form" },
            message,
            h("div", { class: "sup-settings-actions" }, button)
        )
    );
}

/* ============================================================
   PAGE RENDER
   ============================================================ */

export async function render({ view }) {
    if (!view) {
        throw new Error("Supplier Settings requires a view element.");
    }

    cleanup();

    const page = h(
        "section",
        { class: "sup-settings" },

        h(
            "div",
            { class: "sup-page-heading" },
            h("h1", {}, "Settings"),
            h(
                "p",
                { class: "muted" },
                "Manage your profile and how the Supplier Portal looks."
            )
        )
    );

    const holder = h("div");

    page.append(holder);
    view.replaceChildren(page);

    try {
        const { data, error } = await supabase.auth.getUser();

        if (error) throw error;

        const user = data?.user;

        if (!user) {
            throw new Error("No authenticated user found.");
        }

        const name = getSupplierName(user);
        const avatarPath = user.user_metadata?.avatar_path || null;

        // Keep the original path so the previous image can be removed
        // only after the new image has been saved successfully.
        const initialAvatarPath = avatarPath;

        const signedUrl = await getProfileImageUrl(avatarPath);

        updateSupplierTopbarAvatar(name, signedUrl);

        let profileAvatarElement = null;

        const modal = createChangeProfileModal(
            user,
            signedUrl,
            async ({ avatarPath: newPath, signedUrl: newUrl }) => {
                const updatedAvatar = createProfileImage(
                    name,
                    newUrl,
                    "sup-profile-avatar"
                );

                updatedAvatar.addEventListener("click", () => {
                    modal.open();
                });

                updatedAvatar.addEventListener("keydown", event => {
                    if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        modal.open();
                    }
                });

                if (profileAvatarElement) {
                    profileAvatarElement.replaceWith(updatedAvatar);
                    profileAvatarElement = updatedAvatar;
                }
            }
        );

        // Pass the old image path to the modal for cleanup after upload.
        modal.element.dataset.initialAvatarPath = initialAvatarPath || "";

        const profile = profilePanel(
            user,
            signedUrl,
            modal.open
        );

        profileAvatarElement = profile.querySelector
            ? profile.querySelector(".sup-profile-avatar")
            : null;

        holder.replaceChildren(
            h(
                "div",
                { class: "sup-settings-grid" },

                profile,

                h(
                    "div",
                    { class: "sup-settings-stack" },

                    appearancePanel(),
                    securityPanel(user),
                    sessionsPanel(user)
                )
            ),

            modal.element
        );

        activeProfileModalCleanup = modal.cleanup;

    } catch (error) {
        console.error("Supplier Settings failed to load:", error);

        holder.replaceChildren(
            h(
                "p",
                { class: "sup-settings-msg error" },
                "Unable to load your settings. Please refresh the page or log in again."
            )
        );
    }
}

/* ============================================================
   CLEANUP
   ============================================================ */

export function cleanup() {
    stopCooldownTimer();
    revokePreviewUrl();

    if (activeProfileModalCleanup) {
        activeProfileModalCleanup();
        activeProfileModalCleanup = null;
    }
}
