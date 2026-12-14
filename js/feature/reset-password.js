
import { supabase } from "../connection.js";

const form = document.getElementById("resetPasswordForm");
const emailInput = document.getElementById("recoveryEmail");
const otpInput = document.getElementById("recoveryCode");
const passwordInput = document.getElementById("newPassword");
const confirmPasswordInput = document.getElementById("confirmPassword");
const message = document.getElementById("message");
const saveButton = document.getElementById("saveButton");

function showMessage(text, isError = false) {
    message.textContent = text;
    message.hidden = false;
    message.setAttribute("aria-live", isError ? "assertive" : "polite");
    message.style.background = isError ? "#FCE8E6" : "#E8EDDF";
    message.style.color = isError ? "#A12622" : "#35452D";
}

function isStrongPassword(password) {
    return (
        password.length >= 12 &&
        /[a-z]/.test(password) &&
        /[A-Z]/.test(password) &&
        /\d/.test(password) &&
        /[^A-Za-z0-9]/.test(password)
    );
}

// Automatically populate the email from the Forgot Password page.
const params = new URLSearchParams(window.location.search);
const requestedEmail = params.get("email");

if (requestedEmail) {
    emailInput.value = requestedEmail;
}

form.addEventListener("submit", async (event) => {
    event.preventDefault();

    const email = emailInput.value.trim().toLowerCase();
    const code = otpInput.value.trim();
    const password = passwordInput.value;
    const confirmPassword = confirmPasswordInput.value;

    if (!email || !emailInput.validity.valid) {
        showMessage("Please enter a valid email address.", true);
        return;
    }

    if (!/^\d{6}$/.test(code)) {
        showMessage("Please enter the 6-digit verification code.", true);
        return;
    }

    if (!isStrongPassword(password)) {
        showMessage(
            "Use at least 12 characters, including uppercase and lowercase letters, a number, and a symbol.",
            true
        );
        return;
    }

    if (password !== confirmPassword) {
        showMessage("The passwords do not match.", true);
        return;
    }

    saveButton.disabled = true;

    const buttonText = saveButton.querySelector("span");

    if (buttonText) {
        buttonText.textContent = "Verifying...";
    }

    message.hidden = true;

    try {
        // Verify the six-digit Supabase Recovery OTP.
        const { error: verifyError } = await supabase.auth.verifyOtp({
            email,
            token: code,
            type: "recovery"
        });

        if (verifyError) {
            throw verifyError;
        }

        if (buttonText) {
            buttonText.textContent = "Updating...";
        }

        // Update the password after successful OTP verification.
        const { error: updateError } = await supabase.auth.updateUser({
            password
        });

        if (updateError) {
            throw updateError;
        }

        showMessage(
            "Your password has been changed successfully. You can now log in with your new password."
        );

        form.reset();

        document.querySelectorAll(".password-toggle[data-target]").forEach((button) => {
            const input = document.getElementById(button.dataset.target);

            if (input) {
                input.type = "password";
            }

            button.textContent = "Show";
            button.setAttribute("aria-label", "Show password");
        });

        await supabase.auth.signOut({ scope: "local" });

    } catch (error) {
        console.error("Password reset error:", error);

        showMessage(
            error.message || "Unable to verify the code or update your password. Please try again.",
            true
        );

    } finally {
        saveButton.disabled = false;

        if (buttonText) {
            buttonText.textContent = "Save new password";
        }
    }
});

// Password visibility controls.
document.querySelectorAll(".password-toggle[data-target]").forEach((button) => {
    button.addEventListener("click", () => {
        const input = document.getElementById(button.dataset.target);

        if (!input) return;

        const isHidden = input.type === "password";

        input.type = isHidden ? "text" : "password";
        button.textContent = isHidden ? "Hide" : "Show";
        button.setAttribute(
            "aria-label",
            isHidden ? "Hide password" : "Show password"
        );
    });
});

// Allow numbers only in the OTP field.
otpInput.addEventListener("input", () => {
    otpInput.value = otpInput.value.replace(/\D/g, "").slice(0, 6);
});
