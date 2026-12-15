
import { supabase } from "../connection.js";

import {
    buyerReady,
    hasPermission,
    requirePermission
} from "./main.js";

const TABLE_CART = "buyer_cart_items";

const MIN_PASSWORD_LENGTH = 15;
const OTP_LENGTH = 6;
const OTP_COOLDOWN = 60;

const PROFILE_BUCKET = "change-profile";
const PROFILE_MAX_SIZE = 3 * 1024 * 1024;
const PROFILE_ALLOWED_TYPES = [
    "image/jpeg",
    "image/png",
    "image/webp"
];

const state = {
    user: null,
    otpSent: false,
    verified: false,
    submitting: false,
    cooldown: null
};

const otp = {
    box: null,
    input: null,
    resend: null,
    strength: null
};

const el = {
    todayLabel: document.getElementById("todayLabel"),
    userName: document.getElementById("userName"),
    userInitial: document.getElementById("userInitial"),
    logoutBtn: document.getElementById("logoutBtn"),
    cartCount: document.getElementById("cartCount"),
    toastStack: document.getElementById("toastStack"),

    loading: document.getElementById("profileLoading"),
    error: document.getElementById("profileError"),
    layout: document.getElementById("profileLayout"),

    avatar: document.getElementById("profileAvatar"),
    name: document.getElementById("profileName"),
    emailText: document.getElementById("profileEmailText"),
    typeBadge: document.getElementById("profileTypeBadge"),
    since: document.getElementById("profileSince"),

    detailsForm: document.getElementById("detailsForm"),
    fullName: document.getElementById("fullName"),
    email: document.getElementById("email"),
    phone: document.getElementById("phone"),
    buyerType: document.getElementById("buyerType"),
    businessField: document.getElementById("businessField"),
    businessName: document.getElementById("businessName"),
    deliveryAddress: document.getElementById("deliveryAddress"),
    saveDetailsBtn: document.getElementById("saveDetailsBtn"),

    passwordForm: document.getElementById("passwordForm"),
    newPassword: document.getElementById("newPassword"),
    confirmPassword: document.getElementById("confirmPassword"),
    savePasswordBtn: document.getElementById("savePasswordBtn")
};

/* ============================================================
   HELPERS
   ============================================================ */

function showToast(message, type = "success") {
    if (!el.toastStack) return;

    const toast = document.createElement("div");
    toast.className = `produce-toast ${type}`;
    toast.textContent = message;

    el.toastStack.appendChild(toast);

    requestAnimationFrame(() => toast.classList.add("show"));

    window.setTimeout(() => {
        toast.classList.remove("show");
        window.setTimeout(() => toast.remove(), 250);
    }, 3000);
}

function setToday() {
    if (!el.todayLabel) return;

    el.todayLabel.textContent = new Intl.DateTimeFormat("en-PH", {
        weekday: "short",
        month: "short",
        day: "numeric",
        year: "numeric"
    }).format(new Date());
}

function showError(message) {
    if (el.loading) el.loading.hidden = true;
    if (el.layout) el.layout.hidden = true;

    if (el.error) {
        el.error.textContent = message;
        el.error.hidden = false;
    }
}

function setInvalid(input, invalid) {
    if (!input) return;

    if (invalid) {
        input.setAttribute("aria-invalid", "true");
    } else {
        input.removeAttribute("aria-invalid");
    }
}

function getDisplayName(user) {
    const metadata = user.user_metadata || {};

    return (
        metadata.full_name ||
        metadata.fullName ||
        metadata.name ||
        user.email ||
        "Buyer"
    );
}

function getInitial(name) {
    return name.trim().charAt(0).toUpperCase() || "B";
}

function typeLabel(type) {
    return type === "business" ? "Business" : "Individual";
}

function hideProfilePage() {
    if (el.loading) el.loading.hidden = true;
    if (el.layout) el.layout.hidden = true;
    if (el.error) el.error.hidden = true;

    const main = document.querySelector("main");

    if (main) main.hidden = true;

    let denied = document.getElementById("profileAccessDenied");

    if (!denied) {
        denied = document.createElement("section");
        denied.id = "profileAccessDenied";
        denied.className = "access-denied";

        denied.innerHTML = `
            <div class="access-denied-content">
                <h2>Access Restricted</h2>
                <p>You do not have permission to view your profile.</p>
            </div>
        `;

        (main?.parentElement || document.body).appendChild(denied);
    }

    denied.hidden = false;
}

/* ============================================================
   AUTH AUDIT
   ============================================================ */

async function writeAuthAudit(action, userId, newData = {}) {
    if (!userId) {
        console.error("Buyer auth audit skipped: User ID unavailable.");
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
        console.error("Buyer auth audit failed:", {
            action,
            error
        });

        return { success: false, error };
    }

    return { success: true, data };
}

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

async function getProfileSignedUrl(path) {
    if (!path) return null;

    const { data, error } = await supabase.storage
        .from(PROFILE_BUCKET)
        .createSignedUrl(path, 3600);

    if (error) {
        console.error("Profile signed URL failed:", error);
        return null;
    }

    return data?.signedUrl || null;
}

function setProfileAvatar(avatar, name, imageUrl) {
    if (!avatar) return;

    avatar.replaceChildren();

    if (imageUrl) {
        const image = document.createElement("img");

        image.src = imageUrl;
        image.alt = "Account profile picture";
        image.loading = "eager";

        image.style.width = "100%";
        image.style.height = "100%";
        image.style.objectFit = "cover";
        image.style.objectPosition = "center 20%";
        image.style.borderRadius = "inherit";
        image.style.display = "block";

        image.addEventListener("error", () => {
            avatar.replaceChildren(
                document.createTextNode(getInitial(name))
            );
        });

        avatar.append(image);
    } else {
        avatar.textContent = getInitial(name);
    }
}

/* ============================================================
   CHANGE PROFILE PICTURE
   ============================================================ */

async function initializeProfilePicture() {
    const user = state.user;

    if (!user) return;

    const metadata = user.user_metadata || {};

    const name =
        metadata.full_name ||
        metadata.fullName ||
        metadata.name ||
        user.email?.split("@")[0] ||
        "Buyer";

    const avatarPath = metadata.avatar_path || "";

    let initialSignedUrl = await getProfileSignedUrl(avatarPath);

    const headerAvatar = el.userInitial;
    const profileAvatar = el.avatar;

    setProfileAvatar(profileAvatar, name, initialSignedUrl);
    setProfileAvatar(headerAvatar, name, initialSignedUrl);

    if (!profileAvatar) return;

    profileAvatar.style.cursor = "pointer";
    profileAvatar.setAttribute("role", "button");
    profileAvatar.setAttribute("tabindex", "0");
    profileAvatar.setAttribute("title", "Change profile picture");
    profileAvatar.setAttribute("aria-label", "Change profile picture");

    const fileInput = document.createElement("input");

    fileInput.type = "file";
    fileInput.accept = PROFILE_ALLOWED_TYPES.join(",");
    fileInput.setAttribute("aria-label", "Choose profile picture");
    fileInput.hidden = true;

    let previewUrl = null;
    let selectedFile = null;
    let uploading = false;

    /* ---------- Modal ---------- */

    const modal = document.createElement("div");

    modal.className = "profile-modal";
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");
    modal.setAttribute("aria-labelledby", "buyerProfileModalTitle");
    modal.hidden = true;

    const modalContent = document.createElement("div");
    modalContent.className = "profile-modal-content";

    const title = document.createElement("h3");
    title.id = "buyerProfileModalTitle";
    title.textContent = "Change profile picture";

    const description = document.createElement("p");
    description.textContent =
        "Choose a JPG, PNG, or WEBP image (maximum 3 MB).";

    const modalPreview = document.createElement("div");
    modalPreview.className = "profile-modal-preview";
    modalPreview.textContent = getInitial(name);

    const modalMessage = document.createElement("p");
    modalMessage.className = "profile-modal-message";
    modalMessage.setAttribute("aria-live", "polite");

    const chooseButton = document.createElement("button");
    chooseButton.type = "button";
    chooseButton.className = "profile-save-btn";
    chooseButton.textContent = "Choose image";

    const cancelButton = document.createElement("button");
    cancelButton.type = "button";
    cancelButton.className = "profile-save-btn";
    cancelButton.textContent = "Cancel";

    const saveButton = document.createElement("button");
    saveButton.type = "button";
    saveButton.className = "profile-save-btn";
    saveButton.textContent = "Save picture";
    saveButton.disabled = true;

    const actions = document.createElement("div");
    actions.className = "profile-modal-actions";
    actions.append(chooseButton, cancelButton, saveButton);

    modalContent.append(
        title,
        description,
        modalPreview,
        fileInput,
        modalMessage,
        actions
    );

    modal.appendChild(modalContent);
    document.body.appendChild(modal);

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

        setProfileAvatar(profileAvatar, name, initialSignedUrl);

        profileAvatar.focus();
    };

    const openModal = () => {
        if (uploading) return;

        modal.hidden = false;

        selectedFile = null;
        fileInput.value = "";

        modalMessage.textContent = "";
        saveButton.disabled = true;

        clearPreview();

        modalPreview.replaceChildren(
            document.createTextNode(getInitial(name))
        );

        const currentImage = profileAvatar.querySelector("img");

        if (currentImage?.src) {
            const image = document.createElement("img");

            image.src = currentImage.src;
            image.alt = "Current profile picture";

            modalPreview.replaceChildren(image);
        }

        cancelButton.focus();
    };

    profileAvatar.addEventListener("click", openModal);

    profileAvatar.addEventListener("keydown", event => {
        if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            openModal();
        }
    });

    chooseButton.addEventListener("click", () => {
        if (!uploading) fileInput.click();
    });

    /* ---------- File Selection ---------- */

    fileInput.addEventListener("change", () => {
        const file = fileInput.files?.[0];

        if (!file) return;

        if (!PROFILE_ALLOWED_TYPES.includes(file.type)) {
            showToast(
                "Only JPG, PNG, and WEBP images are allowed.",
                "error"
            );

            fileInput.value = "";
            selectedFile = null;
            saveButton.disabled = true;
            return;
        }

        if (file.size > PROFILE_MAX_SIZE) {
            showToast(
                "Profile picture must not exceed 3 MB.",
                "error"
            );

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
        if (event.target === modal) closeModal();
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
            showToast("Unsupported image format.", "error");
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

            const { error: uploadError } = await supabase.storage
                .from(PROFILE_BUCKET)
                .upload(filePath, selectedFile, {
                    cacheControl: "3600",
                    contentType: selectedFile.type,
                    upsert: false
                });

            if (uploadError) throw uploadError;

            uploadedPath = filePath;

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
            state.user = updateResult.user;

            const signedUrl = await getProfileSignedUrl(filePath);

            if (!signedUrl) {
                throw new Error(
                    "Picture saved, but its display URL could not be generated."
                );
            }

            initialSignedUrl = signedUrl;

            setProfileAvatar(profileAvatar, name, signedUrl);
            setProfileAvatar(headerAvatar, name, signedUrl);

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

            modal.hidden = true;

            selectedFile = null;
            fileInput.value = "";

            clearPreview();

            modalMessage.textContent = "";
            saveButton.disabled = true;
            saveButton.textContent = "Save picture";

            showToast("Profile picture updated successfully.");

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

            showToast(
                error?.message || "Could not upload profile picture.",
                "error"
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
}

/* ============================================================
   CART COUNT
   ============================================================ */

async function loadCartCount() {
    if (
        !state.user ||
        !el.cartCount ||
        !hasPermission("cart.view")
    ) {
        if (el.cartCount) el.cartCount.hidden = true;
        return;
    }

    const { count, error } = await supabase
        .from(TABLE_CART)
        .select("cart_item_id", {
            count: "exact",
            head: true
        })
        .eq("buyer_id", state.user.id);

    if (error) {
        console.warn("Unable to load cart count:", error.message);
        return;
    }

    const total = Number(count || 0);

    el.cartCount.textContent = total > 99 ? "99+" : String(total);
    el.cartCount.hidden = total === 0;
}

/* ============================================================
   PROFILE IDENTITY
   ============================================================ */

function renderIdentity() {
    const user = state.user;

    if (!user) return;

    const metadata = user.user_metadata || {};
    const displayName = getDisplayName(user);

    const type = metadata.buyer_type === "business"
        ? "business"
        : "individual";

    if (el.userName) {
        el.userName.textContent = displayName;
    }

    if (el.userInitial && !el.userInitial.querySelector("img")) {
        el.userInitial.textContent = getInitial(displayName);
    }

    if (el.avatar && !el.avatar.querySelector("img")) {
        el.avatar.textContent = getInitial(displayName);
    }

    if (el.name) {
        el.name.textContent =
            type === "business" && metadata.business_name
                ? metadata.business_name
                : displayName;
    }

    if (el.emailText) {
        el.emailText.textContent = user.email || "—";
    }

    if (el.typeBadge) {
        el.typeBadge.textContent = typeLabel(type);
    }

    if (el.since) {
        el.since.textContent = user.created_at
            ? `Member since ${new Intl.DateTimeFormat("en-PH", {
                month: "long",
                year: "numeric"
            }).format(new Date(user.created_at))}`
            : "";
    }
}

function fillForm() {
    const user = state.user;

    if (!user) return;

    const metadata = user.user_metadata || {};

    if (el.fullName) {
        el.fullName.value =
            metadata.full_name ||
            metadata.fullName ||
            metadata.name ||
            "";
    }

    if (el.email) el.email.value = user.email || "";
    if (el.phone) el.phone.value = metadata.phone || "";

    if (el.buyerType) {
        el.buyerType.value =
            metadata.buyer_type === "business"
                ? "business"
                : "individual";
    }

    if (el.businessName) {
        el.businessName.value = metadata.business_name || "";
    }

    if (el.deliveryAddress) {
        el.deliveryAddress.value = metadata.delivery_address || "";
    }

    toggleBusinessField();
}

function toggleBusinessField() {
    if (!el.buyerType || !el.businessField) return;

    const isBusiness = el.buyerType.value === "business";

    el.businessField.hidden = !isBusiness;

    if (!isBusiness) {
        setInvalid(el.businessName, false);
    }
}

/* ============================================================
   PROFILE DETAILS
   ============================================================ */

async function saveDetails(event) {
    event.preventDefault();

    if (!requirePermission("profile.edit")) return;

    const fullName = el.fullName.value.trim();
    const phone = el.phone.value.trim();

    const buyerType = el.buyerType.value === "business"
        ? "business"
        : "individual";

    const businessName = el.businessName.value.trim();
    const deliveryAddress = el.deliveryAddress.value.trim();

    [
        el.fullName,
        el.phone,
        el.businessName
    ].forEach(input => setInvalid(input, false));

    if (!fullName) {
        setInvalid(el.fullName, true);
        showToast("Please enter your full name.", "error");
        el.fullName.focus();
        return;
    }

    if (phone && !/^[0-9+()\-\s]{7,20}$/.test(phone)) {
        setInvalid(el.phone, true);
        showToast("Please enter a valid phone number.", "error");
        el.phone.focus();
        return;
    }

    if (buyerType === "business" && !businessName) {
        setInvalid(el.businessName, true);
        showToast("Please enter your business name.", "error");
        el.businessName.focus();
        return;
    }

    const originalText = el.saveDetailsBtn.textContent;

    el.saveDetailsBtn.disabled = true;
    el.saveDetailsBtn.textContent = "Saving...";

    try {
        const { data, error } = await supabase.auth.updateUser({
            data: {
                full_name: fullName,
                phone,
                buyer_type: buyerType,
                business_name: buyerType === "business"
                    ? businessName
                    : "",
                delivery_address: deliveryAddress
            }
        });

        if (error) throw error;

        state.user = data.user || state.user;

        renderIdentity();
        fillForm();

        showToast("Profile saved.", "success");

    } catch (error) {
        console.error("Profile update failed:", error);

        showToast(
            error?.message || "Unable to save your profile.",
            "error"
        );

    } finally {
        el.saveDetailsBtn.disabled = false;
        el.saveDetailsBtn.textContent = originalText;
    }
}

/* ============================================================
   CHANGE PASSWORD
   OTP-BASED PASSWORD RECOVERY
   ============================================================ */

function setVisible(node, visible) {
    if (!node) return;

    node.hidden = !visible;
    node.style.display = visible ? "" : "none";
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
        return { label: "Weak", color: "var(--error)" };
    }

    if (points <= 3) {
        return { label: "Fair", color: "var(--warning)" };
    }

    if (points === 4) {
        return { label: "Good", color: "var(--success)" };
    }

    return { label: "Strong", color: "var(--success)" };
}

function updateStrength() {
    const password = el.newPassword.value;

    setVisible(otp.strength, Boolean(password));

    if (!password) return;

    const result = passwordStrength(password);

    otp.strength.textContent = `Password strength: ${result.label}`;
    otp.strength.style.color = result.color;
}

function setPasswordsVisible(visible) {
    const type = visible ? "text" : "password";

    el.newPassword.type = type;
    el.confirmPassword.type = type;
}

function passwordButtonText() {
    if (!state.otpSent) return "Send OTP";
    if (state.verified) return "Change password";

    return "Verify and change password";
}

function buildPasswordExtras() {
    const form = el.passwordForm;
    const confirmInput = el.confirmPassword;

    if (!form || !el.newPassword || !confirmInput || !el.savePasswordBtn) {
        return;
    }

    const newField = el.newPassword.parentElement;
    const confirmField = confirmInput.parentElement;

    const strength = document.createElement("small");
    strength.className = "profile-hint";
    strength.setAttribute("aria-live", "polite");

    const showLabel = document.createElement("label");

    showLabel.style.cssText =
        "grid-column: 1 / -1; display: flex; align-items: center; gap: 8px;";

    const showToggle = document.createElement("input");
    showToggle.type = "checkbox";

    showToggle.addEventListener("change", () => {
        setPasswordsVisible(showToggle.checked);
    });

    showLabel.append(showToggle, "Show passwords");

    const box = document.createElement("div");
    box.className = "profile-field profile-field-full";

    const label = document.createElement("label");
    label.htmlFor = "passwordOtp";
    label.textContent = "Verification code (OTP)";

    const input = document.createElement("input");
    input.id = "passwordOtp";
    input.className = confirmInput.className;
    input.type = "text";
    input.inputMode = "numeric";
    input.autocomplete = "one-time-code";
    input.maxLength = OTP_LENGTH;
    input.placeholder = `Enter your ${OTP_LENGTH}-digit code`;

    input.addEventListener("input", () => {
        input.value = input.value.replace(/\D/g, "").slice(0, OTP_LENGTH);
        setInvalid(input, false);
    });

    const resend = document.createElement("button");
    resend.type = "button";
    resend.className = el.savePasswordBtn.className;
    resend.textContent = "Resend code";

    resend.addEventListener("click", resendOtp);

    box.append(label, input, resend);

    newField.append(strength);
    confirmField.after(showLabel, box);

    el.newPassword.minLength = MIN_PASSWORD_LENGTH;
    el.newPassword.placeholder = `At least ${MIN_PASSWORD_LENGTH} characters`;

    el.newPassword.addEventListener("input", updateStrength);

    Object.assign(otp, {
        box,
        input,
        resend,
        strength
    });

    setVisible(strength, false);
    setVisible(box, false);

    el.savePasswordBtn.textContent = passwordButtonText();
}

function resetResend() {
    window.clearInterval(state.cooldown);
    state.cooldown = null;

    if (!otp.resend) return;

    otp.resend.disabled = false;
    otp.resend.textContent = "Resend code";
}

function startCooldown() {
    let seconds = OTP_COOLDOWN;

    resetResend();

    otp.resend.disabled = true;
    otp.resend.textContent = `Resend code (${seconds}s)`;

    state.cooldown = window.setInterval(() => {
        seconds -= 1;

        if (seconds <= 0) {
            resetResend();
            return;
        }

        otp.resend.textContent = `Resend code (${seconds}s)`;
    }, 1000);
}

async function sendOtp() {
    const email = state.user?.email;

    if (!email) {
        throw new Error("Your account email address is unavailable.");
    }

    const { error } = await supabase.auth.resetPasswordForEmail(email);

    if (error) throw error;

    state.otpSent = true;
    state.verified = false;

    otp.input.value = "";
    otp.input.disabled = false;

    setVisible(otp.box, true);

    startCooldown();

    showToast("Verification code sent to your email.");
}

async function verifyRecoveryOtp() {
    const code = otp.input.value.trim();

    if (!new RegExp(`^\\d{${OTP_LENGTH}}$`).test(code)) {
        setInvalid(otp.input, true);
        otp.input.focus();

        throw new Error(
            `Enter the valid ${OTP_LENGTH}-digit verification code.`
        );
    }

    const { error } = await supabase.auth.verifyOtp({
        email: state.user.email,
        token: code,
        type: "recovery"
    });

    if (error) {
        console.error("Recovery OTP verification failed:", error);

        setInvalid(otp.input, true);

        throw new Error(
            "Wrong or expired verification code. Please try again."
        );
    }

    state.verified = true;
    otp.input.disabled = true;
}

async function resendOtp() {
    if (!requirePermission("profile.password")) return;
    if (state.submitting || otp.resend.disabled) return;

    otp.resend.disabled = true;

    try {
        await sendOtp();
        el.savePasswordBtn.textContent = passwordButtonText();

    } catch (error) {
        console.error("Resend recovery OTP failed:", error);

        otp.resend.disabled = false;

        showToast(
            error?.message || "Could not resend the verification code.",
            "error"
        );
    }
}

function resetPasswordForm() {
    el.passwordForm.reset();

    state.otpSent = false;
    state.verified = false;

    otp.input.disabled = false;

    resetResend();
    setPasswordsVisible(false);

    setVisible(otp.box, false);
    setVisible(otp.strength, false);
}

async function changePassword(event) {
    event.preventDefault();

    if (!requirePermission("profile.password")) return;
    if (state.submitting || !otp.input) return;

    const password = el.newPassword.value;
    const confirmation = el.confirmPassword.value;

    [
        el.newPassword,
        el.confirmPassword,
        otp.input
    ].forEach(input => setInvalid(input, false));

    if (password.length < MIN_PASSWORD_LENGTH) {
        setInvalid(el.newPassword, true);

        showToast(
            `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`,
            "error"
        );

        el.newPassword.focus();
        return;
    }

    if (password !== confirmation) {
        setInvalid(el.confirmPassword, true);

        showToast("Passwords do not match.", "error");

        el.confirmPassword.focus();
        return;
    }

    state.submitting = true;
    el.savePasswordBtn.disabled = true;

    try {
        if (!state.otpSent) {
            el.savePasswordBtn.textContent = "Sending OTP...";

            await sendOtp();

            otp.input.focus();
            return;
        }

        if (!state.verified) {
            el.savePasswordBtn.textContent = "Verifying...";

            await verifyRecoveryOtp();
        }

        el.savePasswordBtn.textContent = "Updating...";

        const { error } = await supabase.auth.updateUser({ password });

        if (error) throw error;

        await writeAuthAudit(
            "password_changed",
            state.user?.id,
            {
                method: "email_otp_recovery",
                role: "buyer"
            }
        );

        resetPasswordForm();

        showToast("Password updated.", "success");

    } catch (error) {
        console.error("Password update failed:", error);

        showToast(
            error?.message || "Unable to update your password.",
            "error"
        );

    } finally {
        state.submitting = false;
        el.savePasswordBtn.disabled = false;
        el.savePasswordBtn.textContent = passwordButtonText();
    }
}

/* ============================================================
   PERMISSION VISIBILITY
   ============================================================ */

function applyProfilePermissions() {
    const canEdit = hasPermission("profile.edit");
    const canChangePassword = hasPermission("profile.password");

    if (el.detailsForm) {
        el.detailsForm.hidden = !canEdit;
    }

    if (el.passwordForm) {
        el.passwordForm.hidden = !canChangePassword;
    }

    if (el.cartCount && !hasPermission("cart.view")) {
        el.cartCount.hidden = true;
    }
}

/* ============================================================
   EVENTS
   ============================================================ */

function bindEvents() {
    el.buyerType?.addEventListener(
        "change",
        toggleBusinessField
    );

    if (
        el.detailsForm &&
        hasPermission("profile.edit")
    ) {
        el.detailsForm.addEventListener(
            "submit",
            saveDetails
        );
    }

    if (
        el.passwordForm &&
        hasPermission("profile.password")
    ) {
        buildPasswordExtras();

        el.passwordForm.addEventListener(
            "submit",
            changePassword
        );
    }

    [
        el.fullName,
        el.phone,
        el.businessName,
        el.newPassword,
        el.confirmPassword
    ].forEach(input => {
        input?.addEventListener("input", () => {
            setInvalid(input, false);
        });
    });
}

/* ============================================================
   INITIALIZATION
   ============================================================ */

async function init() {
    const auth = await buyerReady;

    if (!auth) return;

    if (!hasPermission("profile.view")) {
        hideProfilePage();
        return;
    }

    try {
        state.user = auth.user;

        setToday();
        applyProfilePermissions();
        bindEvents();

        renderIdentity();
        fillForm();

        if (el.loading) {
            el.loading.hidden = true;
        }

        if (el.layout) {
            el.layout.hidden = false;
        }

        await initializeProfilePicture();

        if (hasPermission("cart.view")) {
            await loadCartCount();
        }

    } catch (error) {
        console.error("Profile loading failed:", error);

        showError(
            error?.message || "Unable to load your profile."
        );
    }
}

init();
