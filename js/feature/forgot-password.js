
import { supabase } from "../connection.js";

const form = document.getElementById("forgotPasswordForm");
const emailInput = document.getElementById("email");
const message = document.getElementById("message");
const resetButton = document.getElementById("resetButton");

function showMessage(text, isError = false) {
    message.textContent = text;
    message.hidden = false;
    message.setAttribute("aria-live", isError ? "assertive" : "polite");
    message.style.background = isError ? "#FCE8E6" : "#E8EDDF";
    message.style.color = isError ? "#A12622" : "#35452D";
}

function getResetRedirectUrl() {
    const hostname = window.location.hostname;

    if (hostname === "127.0.0.1" || hostname === "localhost") {
        return "http://127.0.0.1:5500/html/reset-password.html";
    }

    if (hostname === "eligiofrancisrobert.github.io") {
        return "https://eligiofrancisrobert.github.io/Tanikala/html/reset-password.html";
    }

    if (hostname === "tanikala.vercel.app") {
        return "https://tanikala.vercel.app/html/reset-password.html";
    }

    throw new Error("Unsupported application domain.");
}

form.addEventListener("submit", async (event) => {
    event.preventDefault();

    const email = emailInput.value.trim().toLowerCase();

    if (!emailInput.validity.valid || !email) {
        showMessage("Please enter a valid email address.", true);
        return;
    }

    resetButton.disabled = true;

    const buttonText = resetButton.querySelector("span");

    if (buttonText) {
        buttonText.textContent = "Sending...";
    }

    message.hidden = true;

    try {
        const redirectUrl = getResetRedirectUrl();

        const { error } = await supabase.auth.resetPasswordForEmail(email);

        if (error) {
            throw error;
        }

        const destination = new URL(redirectUrl);
        destination.searchParams.set("email", email);

        window.location.assign(destination.toString());

    } catch (error) {
        console.error("Password recovery error:", error);

        showMessage(
            error.message === "Unsupported application domain."
                ? "This application domain is not configured for password recovery."
                : "Unable to send the verification code. Please try again later.",
            true
        );

    } finally {
        resetButton.disabled = false;

        if (buttonText) {
            buttonText.textContent = "Send verification code";
        }
    }
});
