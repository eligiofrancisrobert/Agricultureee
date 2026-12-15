
import { supabase } from "../connection.js";
import { h, toast } from "../admin/ui.js";

const MIN_PASSWORD_LENGTH = 15;
const OTP_LENGTH = 6;
const OTP_COOLDOWN = 60;

const PROFILE_BUCKET = "change-profile";
const PROFILE_MAX_SIZE = 3 * 1024 * 1024;
const PROFILE_CACHE_TTL = 55 * 60 * 1000;

const PROFILE_ALLOWED_TYPES = [
    "image/jpeg",
    "image/png",
    "image/webp"
];

let cooldownTimer = null;

const stopCooldownTimer = () => {
    clearInterval(cooldownTimer);
    cooldownTimer = null;
};

// ============================================================
// AUTH AUDIT
// ============================================================

async function writeAuthAudit(action, userId, newData = {}) {
    if (!userId) {
        console.error("Auth audit skipped: User ID is unavailable.");
        return { success: false };
    }

    const { data, error } = await supabase.rpc("write_auth_audit", {
        p_action: action,
        p_target_user_id: userId,
        p_old_data: {},
        p_new_data: {
            ...newData,
            recorded_at: new Date().toISOString()
        }
    });

    if (error) {
        console.error("Agricultural Technician auth audit failed:", {
            action,
            error
        });

        return { success: false, error };
    }

    return { success: true, data };
}

/* ============================================================
   TANIKALA - AGRICULTURAL TECHNICIAN SETTINGS
   Panels: Profile, Appearance, Security, Sessions
   ============================================================ */

/* ---------- Helpers ---------- */

const initials = name =>
    (name || "AT")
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
        { class: "at-settings-field" },
        h("small", {}, label),
        h("b", {}, value || "Not set")
    );

const panelHeader = (title, subtitle, extra = "") =>
    h(
        "div",
        { class: "at-settings-panel-header" },
        h(
            "div",
            {},
            h("h3", {}, title),
            h("p", {}, subtitle)
        ),
        extra
    );

/* ============================================================
   PROFILE PICTURE HELPERS
   ============================================================ */

function getProfileExtension(file) {
    const extensions = {
        "image/jpeg": "jpg",
        "image/png": "png",
        "image/webp": "webp"
    };

    return extensions[file.type] || null;
}

function getProfileCacheKey(userId, path) {
    return `at_avatar_${userId}_${path}`;
}

function cacheProfileImage(userId, path, signedUrl) {
    if (!userId || !path || !signedUrl) return;

    try {
        sessionStorage.setItem(
            getProfileCacheKey(userId, path),
            JSON.stringify({
                url: signedUrl,
                expiresAt: Date.now() + PROFILE_CACHE_TTL
            })
        );
    } catch (error) {
        console.warn("Unable to cache profile picture:", error);
    }
}

function clearProfileImageCache(userId, path) {
    if (!userId || !path) return;

    try {
        sessionStorage.removeItem(
            getProfileCacheKey(userId, path)
        );
    } catch (error) {
        console.warn("Unable to clear profile picture cache:", error);
    }
}

async function getProfileSignedUrl(path, userId = null) {
    if (!path) return null;

    const { data, error } = await supabase.storage
        .from(PROFILE_BUCKET)
        .createSignedUrl(path, 3600);

    if (error) {
        console.error("Profile signed URL failed:", error);
        return null;
    }

    const signedUrl = data?.signedUrl || null;

    if (signedUrl && userId) {
        cacheProfileImage(userId, path, signedUrl);
    }

    return signedUrl;
}

function setProfileAvatar(avatar, name, imageUrl) {
    if (!avatar) return;

    avatar.replaceChildren();

    if (imageUrl) {
        const image = h("img", {
            src: imageUrl,
            alt: "Account profile picture",
            loading: "eager",
            decoding: "async"
        });

        image.style.width = "100%";
        image.style.height = "100%";
        image.style.objectFit = "cover";
        image.style.objectPosition = "center 20%";
        image.style.borderRadius = "inherit";
        image.style.display = "block";

        image.addEventListener("error", () => {
            avatar.replaceChildren(
                document.createTextNode(initials(name))
            );
        }, { once: true });

        avatar.append(image);
    } else {
        avatar.textContent = initials(name);
    }
}

/* ============================================================
   PROFILE PANEL
   ============================================================ */

async function profilePanel(user, staff) {
    const email = user?.email || "";

    const name =
        staff?.full_name ||
        user?.user_metadata?.full_name ||
        user?.user_metadata?.fullName ||
        email.split("@")[0] ||
        "Agricultural Technician";

    const status = String(staff?.status || "unknown");

    const isActive = ["active", "approved"].includes(
        status.toLowerCase()
    );

    const avatar = h(
        "span",
        {
            class: "at-profile-avatar",
            role: "button",
            tabindex: "0",
            title: "Change profile picture",
            "aria-label": "Change profile picture"
        },
        initials(name)
    );

    let avatarPath = user?.user_metadata?.avatar_path || "";

    let initialSignedUrl = await getProfileSignedUrl(
        avatarPath,
        user.id
    );

    const headerAvatar = document.getElementById("userInitial");

    setProfileAvatar(avatar, name, initialSignedUrl);

    if (headerAvatar) {
        setProfileAvatar(headerAvatar, name, initialSignedUrl);
    }

    avatar.style.cursor = "pointer";

    /* ---------- File Input ---------- */

    const fileInput = h("input", {
        type: "file",
        accept: PROFILE_ALLOWED_TYPES.join(","),
        "aria-label": "Choose profile picture"
    });

    fileInput.hidden = true;

    let previewUrl = null;
    let selectedFile = null;
    let uploading = false;

    /* ---------- Modal ---------- */

    const modal = h("div", {
        class: "at-profile-modal",
        role: "dialog",
        "aria-modal": "true",
        "aria-labelledby": "atProfileModalTitle"
    });

    modal.hidden = true;

    const modalPreview = h(
        "div",
        { class: "at-profile-modal-preview" },
        initials(name)
    );

    const modalMessage = h("p", {
        class: "at-profile-modal-message",
        "aria-live": "polite"
    });

    const chooseButton = h(
        "button",
        {
            class: "at-button at-button-secondary",
            type: "button"
        },
        "Choose image"
    );

    const cancelButton = h(
        "button",
        {
            class: "at-button at-button-secondary",
            type: "button"
        },
        "Cancel"
    );

    const saveButton = h(
        "button",
        {
            class: "at-button",
            type: "button",
            disabled: true
        },
        "Save picture"
    );

    /* ---------- Modal Helpers ---------- */

    const clearPreview = () => {
        if (previewUrl) {
            URL.revokeObjectURL(previewUrl);
            previewUrl = null;
        }
    };

    const closeModal = () => {
        if (uploading) return;

        modal.hidden = true;

        selectedFile = null;
        fileInput.value = "";

        clearPreview();

        modalMessage.textContent = "";
        saveButton.disabled = true;

        setProfileAvatar(avatar, name, initialSignedUrl);
    };

    const openModal = () => {
        modal.hidden = false;

        selectedFile = null;
        fileInput.value = "";

        modalMessage.textContent = "";
        saveButton.disabled = true;

        clearPreview();

        modalPreview.replaceChildren(
            document.createTextNode(initials(name))
        );

        const currentImage = avatar.querySelector("img");

        if (currentImage?.src) {
            const image = document.createElement("img");

            image.src = currentImage.src;
            image.alt = "Current profile picture";

            modalPreview.replaceChildren(image);
        }

        cancelButton.focus();
    };

    avatar.addEventListener("click", openModal);

    avatar.addEventListener("keydown", event => {
        if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            openModal();
        }
    });

    chooseButton.addEventListener("click", () => {
        if (!uploading) {
            fileInput.click();
        }
    });

    /* ---------- File Selection ---------- */

    fileInput.addEventListener("change", () => {
        const file = fileInput.files?.[0];

        if (!file) return;

        if (!PROFILE_ALLOWED_TYPES.includes(file.type)) {
            toast("Only JPG, PNG, and WEBP images are allowed.");

            fileInput.value = "";
            selectedFile = null;
            saveButton.disabled = true;

            return;
        }

        if (file.size > PROFILE_MAX_SIZE) {
            toast("Profile picture must not exceed 3 MB.");

            fileInput.value = "";
            selectedFile = null;
            saveButton.disabled = true;

            return;
        }

        clearPreview();

        selectedFile = file;
        previewUrl = URL.createObjectURL(file);

        const image = document.createElement("img");

        image.src = previewUrl;
        image.alt = "New profile picture preview";

        modalPreview.replaceChildren(image);

        modalMessage.textContent = file.name;
        saveButton.disabled = false;
    });

    cancelButton.addEventListener("click", closeModal);

    modal.addEventListener("click", event => {
        if (event.target === modal) {
            closeModal();
        }
    });

    const handleEscape = event => {
        if (event.key === "Escape" && !modal.hidden) {
            closeModal();
        }
    };

    document.addEventListener("keydown", handleEscape);

    /* ---------- Save Profile Picture ---------- */

    saveButton.addEventListener("click", async () => {
        if (!selectedFile || uploading) return;

        const extension = getProfileExtension(selectedFile);

        if (!extension) {
            toast("Unsupported image format.");
            return;
        }

        uploading = true;

        chooseButton.disabled = true;
        cancelButton.disabled = true;
        saveButton.disabled = true;
        saveButton.textContent = "Uploading...";

        modalMessage.textContent = "Uploading your profile picture...";

        let uploadedPath = null;
        let metadataUpdated = false;

        try {
            const {
                data: currentUserResult,
                error: currentUserError
            } = await supabase.auth.getUser();

            if (currentUserError) throw currentUserError;

            const currentUser = currentUserResult?.user;

            if (!currentUser || currentUser.id !== user.id) {
                throw new Error(
                    "Authenticated account could not be verified."
                );
            }

            const previousPath =
                currentUser.user_metadata?.avatar_path || "";

            const filePath =
                `${user.id}/profile-${Date.now()}.${extension}`;

            // Upload new image.
            const { error: uploadError } = await supabase.storage
                .from(PROFILE_BUCKET)
                .upload(filePath, selectedFile, {
                    cacheControl: "3600",
                    contentType: selectedFile.type,
                    upsert: false
                });

            if (uploadError) throw uploadError;

            uploadedPath = filePath;

            // Update Auth metadata.
            const updatedMetadata = {
                ...(currentUser.user_metadata || {}),
                avatar_path: filePath
            };

            const {
                data: updateResult,
                error: updateError
            } = await supabase.auth.updateUser({
                data: updatedMetadata
            });

            if (updateError) throw updateError;

            if (!updateResult?.user) {
                throw new Error(
                    "Profile picture metadata could not be confirmed."
                );
            }

            metadataUpdated = true;

            // Generate signed URL and synchronize cache.
            const signedUrl = await getProfileSignedUrl(
                filePath,
                user.id
            );

            if (!signedUrl) {
                throw new Error(
                    "Picture saved, but its display URL could not be generated."
                );
            }

            // Update current path and URL.
            avatarPath = filePath;
            initialSignedUrl = signedUrl;

            // Update Settings avatar immediately.
            setProfileAvatar(avatar, name, signedUrl);

            // Update top-right avatar if the Settings selector exists.
            const currentHeaderAvatar =
                document.getElementById("userInitial");

            if (currentHeaderAvatar) {
                setProfileAvatar(
                    currentHeaderAvatar,
                    name,
                    signedUrl
                );
            }

            // Ensure the new path has the correct cached URL.
            cacheProfileImage(
                user.id,
                filePath,
                signedUrl
            );

            // Clear old cached image URL.
            if (previousPath && previousPath !== filePath) {
                clearProfileImageCache(user.id, previousPath);
            }

            // Refresh the actual top-right avatar in main.js.
            if (typeof window.refreshAgriculturalTechnicianAvatar === "function") {
                await window.refreshAgriculturalTechnicianAvatar(filePath);
            } else {
                console.warn(
                    "Top-right avatar refresh function is unavailable."
                );
            }

            // Remove old image only after successful metadata update.
            if (previousPath && previousPath !== filePath) {
                const { error: removeError } = await supabase.storage
                    .from(PROFILE_BUCKET)
                    .remove([previousPath]);

                if (removeError) {
                    console.warn(
                        "Previous profile picture could not be removed:",
                        removeError
                    );
                }
            }

            // Close modal.
            modal.hidden = true;

            selectedFile = null;
            fileInput.value = "";

            clearPreview();

            modalMessage.textContent = "";
            saveButton.disabled = true;
            saveButton.textContent = "Save picture";

            toast("Profile picture updated successfully.");

        } catch (error) {
            console.error("Profile picture upload failed:", error);

            if (uploadedPath && !metadataUpdated) {
                const { error: cleanupError } = await supabase.storage
                    .from(PROFILE_BUCKET)
                    .remove([uploadedPath]);

                if (cleanupError) {
                    console.warn(
                        "Uploaded profile cleanup failed:",
                        cleanupError
                    );
                }
            }

            modalMessage.textContent =
                error?.message || "Unable to update profile picture.";

            toast(
                error?.message || "Could not upload profile picture."
            );

        } finally {
            uploading = false;

            chooseButton.disabled = false;
            cancelButton.disabled = false;

            if (!modal.hidden) {
                saveButton.disabled = !selectedFile;
                saveButton.textContent = "Save picture";
            }
        }
    });

    /* ---------- Modal Content ---------- */

    modal.append(
        h(
            "div",
            { class: "at-profile-modal-content" },

            h(
                "h3",
                { id: "atProfileModalTitle" },
                "Change profile picture"
            ),

            h(
                "p",
                {},
                "Choose a JPG, PNG, or WEBP image (maximum 3 MB)."
            ),

            modalPreview,
            fileInput,
            modalMessage,

            h(
                "div",
                { class: "at-profile-modal-actions" },
                chooseButton,
                cancelButton,
                saveButton
            )
        )
    );

    document.body.append(modal);

    /* ---------- Copy Email ---------- */

    const copyEmail = email
        ? h(
            "button",
            {
                class: "at-button at-button-secondary",
                type: "button",
                onclick: async () => {
                    try {
                        await navigator.clipboard.writeText(email);
                        toast("Email copied.");
                    } catch (error) {
                        console.error("Copy failed:", error);
                        toast("Could not copy the email.");
                    }
                }
            },
            "Copy email"
        )
        : "";

    return h(
        "section",
        { class: "at-settings-panel" },

        panelHeader(
            "Profile",
            "Your account details",
            h("span", { class: "at-pill" }, "Agricultural Technician")
        ),

        h(
            "div",
            { class: "at-profile-head" },

            avatar,

            h(
                "div",
                { class: "at-profile-main" },
                h("b", {}, name),
                h("small", {}, email || "No email on file")
            ),

            copyEmail
        ),

        h(
            "div",
            { class: "at-settings-fields" },

            field("Full name", name),
            field("Email", email),
            field("Role", "Agricultural Technician"),
            field("Staff ID", staff?.staff_id),
            field("Account ID", user?.id),
            status !== "unknown"
                ? field("Account status", isActive ? "Active" : status)
                : "",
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
        { class: "at-settings-panel" },

        panelHeader(
            "Appearance",
            "Choose how the Agricultural Technician Portal looks"
        ),

        h(
            "ul",
            { class: "at-settings-list" },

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
                    { class: "at-switch" },
                    toggle,
                    h("span")
                )
            )
        )
    );
}

/* ============================================================
   SECURITY PANEL
   OTP-BASED PASSWORD RECOVERY
   ============================================================ */

function securityPanel(email, userId) {
    const message = h("p", { class: "at-settings-msg error" });
    message.hidden = true;

    const newPassword = h("input", {
        class: "at-form-input",
        id: "atNewPassword",
        type: "password",
        autocomplete: "new-password",
        placeholder: `At least ${MIN_PASSWORD_LENGTH} characters`
    });

    const confirmPassword = h("input", {
        class: "at-form-input",
        id: "atConfirmPassword",
        type: "password",
        autocomplete: "new-password",
        placeholder: "Re-enter the new password"
    });

    const submit = h(
        "button",
        { class: "at-button", type: "submit" },
        "Send OTP"
    );

    const strengthFill = h("div", { class: "at-strength-fill" });
    const strengthText = h("small", {});

    const strength = h(
        "div",
        { class: "at-strength", "aria-live": "polite" },
        h("div", { class: "at-strength-bar" }, strengthFill),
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
        id: "atShowPasswords"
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
        class: "at-form-input",
        id: "atOtp",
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
            class: "at-button at-button-secondary",
            type: "button"
        },
        "Resend code"
    );

    const otpBox = h(
        "div",
        { class: "at-settings-form-field" },
        h("label", { for: "atOtp" }, "Verification code (OTP)"),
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

        const { data: userResult, error: userError } =
            await supabase.auth.getUser();

        if (userError) throw userError;

        if (!userResult?.user?.id || userResult.user.id !== userId) {
            throw new Error(
                "Authenticated account could not be verified. Please refresh and try again."
            );
        }

        const { error } = await supabase.auth.updateUser({
            password: newPassword.value
        });

        if (error) throw error;

        const auditResult = await writeAuthAudit(
            "password_changed",
            userId,
            {
                method: "email_otp_recovery",
                role: "agricultural_technician"
            }
        );

        return {
            auditRecorded: auditResult.success,
            auditError: auditResult.error || null
        };
    };

    const form = h(
        "form",
        { class: "at-settings-form", novalidate: "" },

        h(
            "div",
            { class: "at-settings-form-field" },
            h("label", { for: "atNewPassword" }, "New password"),
            newPassword
        ),

        strength,

        h(
            "div",
            { class: "at-settings-form-field" },
            h("label", { for: "atConfirmPassword" }, "Confirm new password"),
            confirmPassword
        ),

        h(
            "label",
            { for: "atShowPasswords", class: "at-show-passwords" },
            showToggle,
            "Show passwords"
        ),

        otpBox,

        message,

        h("div", { class: "at-settings-actions" }, submit)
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

            const result = await updatePassword();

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

            if (result.auditRecorded) {
                toast("Password updated and recorded in audit logs.");
            } else {
                console.error(
                    "Password changed, but audit logging failed:",
                    result.auditError
                );

                toast(
                    "Password updated, but audit logging failed. Check the browser console."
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
        { class: "at-settings-panel" },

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
    const message = h("p", { class: "at-settings-msg error" });
    message.hidden = true;

    const button = h(
        "button",
        { class: "at-button at-button-secondary", type: "button" },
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

            const { error } = await supabase.auth.signOut({
                scope: "others"
            });

            if (error) throw error;

            const auditResult = await writeAuthAudit(
                "logout_others",
                userId,
                {
                    role: "agricultural_technician",
                    scope: "others"
                }
            );

            if (!auditResult.success) {
                toast("Other devices signed out, but audit logging failed.");
            } else {
                toast("Signed out of all other devices.");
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
        { class: "at-settings-panel" },

        panelHeader(
            "Sessions",
            "Sign out anywhere else your account is signed in"
        ),

        h(
            "div",
            { class: "at-settings-form" },
            message,
            h("div", { class: "at-settings-actions" }, button)
        )
    );
}

/* ============================================================
   PAGE RENDER
   ============================================================ */

export async function render(root, ctx) {
    if (!root) {
        throw new Error(
            "Agricultural Technician Settings requires a root element."
        );
    }

    stopCooldownTimer();

    const page = h(
        "section",
        { class: "at-settings" },

        h(
            "div",
            { class: "at-page-heading" },
            h("h2", {}, "Settings"),
            h(
                "p",
                {},
                "Manage your profile and how the Agricultural Technician Portal looks."
            )
        )
    );

    const holder = h("div");

    page.append(holder);
    root.replaceChildren(page);

    try {
        const { data, error } = await supabase.auth.getUser();

        if (error) throw error;

        const user = data?.user;

        if (!user) {
            throw new Error("No authenticated user found.");
        }

        const profile = await profilePanel(user, ctx?.staff);

        holder.replaceChildren(
            h(
                "div",
                { class: "at-settings-grid" },

                profile,

                h(
                    "div",
                    { class: "at-settings-stack" },

                    appearancePanel(),
                    securityPanel(user.email, user.id),
                    sessionsPanel(user.id)
                )
            )
        );

    } catch (error) {
        console.error(
            "Agricultural Technician Settings failed to load:",
            error
        );

        holder.replaceChildren(
            h(
                "p",
                { class: "at-settings-msg error" },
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
}
