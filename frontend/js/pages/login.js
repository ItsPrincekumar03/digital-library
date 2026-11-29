import { auth } from "../auth.js";
import { ui } from "../ui.js";
import { api } from "../api.js";
import { API_BASE_URL } from "../config.js";

function getSafeNextPage() {
    const requested =
        new URLSearchParams(
            window.location.search
        ).get("next");

    const allowed = new Set([
        "index.html",
        "profile.html",
        "admin.html",
        "private-library.html"
    ]);

    if (
        requested &&
        allowed.has(requested)
    ) {
        if (
            requested === "admin.html" &&
            !auth.isAdmin()
        ) {
            return "profile.html";
        }

        return requested;
    }

    return auth.isAdmin()
        ? "admin.html"
        : "profile.html";
}

export function init() {
    const form =
        document.querySelector("#login-form");

    const errorElement =
        document.querySelector("#form-error");

    const passwordInput =
        document.querySelector("#password");

    const passwordToggle =
        document.querySelector("#password-toggle");

    const googleButtonContainer =
        document.querySelector("#google-signin-button");

    const googleDivider =
        document.querySelector("#google-signin-divider") || document.querySelector(".form-divider");

    const googleStatusElement =
        document.querySelector("#google-signin-status");

    /*
     * Google Sign-In
     */
    if (googleButtonContainer) {
        let gisPollCount = 0;
        const MAX_GIS_POLLS = 50; // up to 5 seconds

        const showGoogleStatus = (message, isError) => {
            if (googleStatusElement) {
                googleStatusElement.textContent = message;
                googleStatusElement.hidden = false;
                googleStatusElement.className = 'google-signin-status ' + (isError ? 'status-error' : 'status-unconfigured');
            }
            if (googleDivider) {
                googleDivider.hidden = false;
            }
        };

        const hideGoogleStatus = () => {
            if (googleStatusElement) {
                googleStatusElement.hidden = true;
                googleStatusElement.textContent = '';
            }
        };

        const renderGsi = (clientId) => {
            if (!clientId) {
                if (googleButtonContainer) googleButtonContainer.hidden = true;
                showGoogleStatus('Google Sign-In is not configured yet.', false);
                return;
            }

            if (typeof google === 'undefined' || !google.accounts || !google.accounts.id) {
                gisPollCount++;
                if (gisPollCount < MAX_GIS_POLLS) {
                    setTimeout(() => renderGsi(clientId), 100);
                    return;
                }
                console.warn('[Google Sign-In] Google Identity Services script failed to load or was blocked.');
                if (googleButtonContainer) googleButtonContainer.hidden = true;
                showGoogleStatus('Google Sign-In is temporarily unavailable.', true);
                return;
            }

            try {
                googleButtonContainer.hidden = false;
                hideGoogleStatus();
                if (googleDivider) {
                    googleDivider.hidden = false;
                }

                google.accounts.id.initialize({
                    client_id: clientId,
                    callback: handleGoogleCredential,
                });

                google.accounts.id.renderButton(
                    googleButtonContainer,
                    {
                        type: 'standard',
                        theme: 'outline',
                        size: 'large',
                        text: 'continue_with',
                        width: 320,
                    }
                );
            } catch (err) {
                console.error('[Google Sign-In] Initialization error:', err);
                if (googleButtonContainer) googleButtonContainer.hidden = true;
                showGoogleStatus('Google Sign-In could not be loaded.', true);
            }
        };

        const initGoogle = async () => {
            if (window.GOOGLE_CLIENT_ID) {
                renderGsi(window.GOOGLE_CLIENT_ID);
                return;
            }

            try {
                const config = await auth.getConfig();
                const clientId = config?.googleClientId || null;
                if (clientId) {
                    window.GOOGLE_CLIENT_ID = clientId;
                    renderGsi(clientId);
                } else {
                    renderGsi(null);
                }
            } catch (err) {
                console.error('[Google Sign-In] Could not fetch configuration:', err);
                if (googleButtonContainer) googleButtonContainer.hidden = true;
                showGoogleStatus('Google Sign-In configuration unavailable.', true);
            }
        };

        initGoogle();
    }

    async function handleGoogleCredential(response) {
        if (!response || !response.credential) {
            ui.showFormError(
                errorElement,
                'Google sign-in failed. Please try again.'
            );
            return;
        }

        const submitButton =
            form.querySelector(
                'button[type="submit"]'
            );

        ui.setButtonLoading(
            submitButton,
            true,
            'Signing in with Google...'
        );

        try {
            const result = await auth.googleLogin(
                response.credential
            );

            if (!result) {
                throw new Error(
                    'Google login succeeded, but the account could not be verified.'
                );
            }

            window.location.assign(
                getSafeNextPage()
            );

        } catch (error) {
            ui.showFormError(
                errorElement,
                error.message ||
                'Google sign-in failed.'
            );
        } finally {
            ui.setButtonLoading(
                submitButton,
                false
            );
        }
    }


    /*
     * Email Verification Handler
     */
    const banner = document.querySelector("#email-verification-banner");
    const resendBtn = document.querySelector("#resend-verification-btn");
    const resendStatus = document.querySelector("#resend-status");
    const emailInput = document.querySelector("#email");

    const urlParams = new URLSearchParams(window.location.search);
    const verifyToken = urlParams.get("verifyToken") || urlParams.get("token");
    const registeredParam = urlParams.get("registered");
    const emailParam = urlParams.get("email");

    if (emailParam && emailInput) {
        emailInput.value = emailParam;
    }

    if (registeredParam && banner) {
        banner.style.display = "block";
        banner.style.background = "#eff6ff";
        banner.style.border = "1px solid #bfdbfe";
        banner.style.color = "#1e40af";
        banner.innerHTML = "<strong>Registration successful!</strong> A verification link was sent to your Gmail address. Please click the link before logging in.";
    }

    if (verifyToken && banner) {
        banner.style.display = "block";
        banner.style.background = "#f8fafc";
        banner.style.border = "1px solid #cbd5e1";
        banner.style.color = "#475569";
        banner.innerHTML = "Verifying your email address...";

        (async () => {
            try {
                const data = await api.get("/auth/verify-email?token=" + encodeURIComponent(verifyToken));
                if (data && data.success) {
                    banner.style.background = "#ecfdf5";
                    banner.style.border = "1px solid #a7f3d0";
                    banner.style.color = "#065f46";
                    banner.innerHTML = "<strong>Email verified successfully!</strong> You can now log in with your credentials.";
                } else {
                    banner.style.background = "#fef2f2";
                    banner.style.border = "1px solid #fecaca";
                    banner.style.color = "#991b1b";
                    banner.innerHTML = "<strong>Verification failed:</strong> " + (data?.message || "Invalid or expired verification token.");
                }
            } catch (err) {
                banner.style.background = "#fef2f2";
                banner.style.border = "1px solid #fecaca";
                banner.style.color = "#991b1b";
                banner.innerHTML = "<strong>Verification error:</strong> " + (err.message || "Unable to connect to server.");
            }
        })();
    }

    if (resendBtn) {
        resendBtn.addEventListener("click", async () => {
            const email = (emailInput ? emailInput.value : "").trim();
            if (!email) {
                if (resendStatus) {
                    resendStatus.hidden = false;
                    resendStatus.style.color = "#dc2626";
                    resendStatus.textContent = "Please enter your Gmail address in the email field above.";
                }
                if (emailInput) emailInput.focus();
                return;
            }

            resendBtn.disabled = true;
            resendBtn.textContent = "Sending...";
            if (resendStatus) {
                resendStatus.hidden = false;
                resendStatus.style.color = "#4b5563";
                resendStatus.textContent = "Sending verification email...";
            }

            try {
                const data = await api.post("/auth/resend-verification", { email });

                if (resendStatus) {
                    resendStatus.style.color = "#16a34a";
                    resendStatus.textContent = (data && data.message) || "Verification link sent!";
                }
            } catch (error) {
                if (resendStatus) {
                    resendStatus.style.color = "#dc2626";
                    const message = (error && error.message) || "Could not send verification link.";
                    if (message.includes("429") || message.toLowerCase().includes("rate")) {
                        resendStatus.textContent = "Too many requests. Please wait and try again.";
                    } else if (message.includes("404")) {
                        resendStatus.textContent = "Verification service is unavailable.";
                    } else {
                        resendStatus.textContent = message;
                    }
                }
            } finally {
                resendBtn.disabled = false;
                resendBtn.textContent = "Resend verification link";
            }
        });
    }

    if (!form) {
        return;
    }

    /*
     * Show / hide password
     */
    if (
        passwordInput &&
        passwordToggle
    ) {
        passwordToggle.addEventListener(
            "click",
            () => {

                if (
                    passwordInput.type === "password"
                ) {

                    passwordInput.type = "text";

                    passwordToggle.textContent = "🙈";

                    passwordToggle.setAttribute(
                        "aria-label",
                        "Hide password"
                    );

                } else {

                    passwordInput.type = "password";

                    passwordToggle.textContent = "👁";

                    passwordToggle.setAttribute(
                        "aria-label",
                        "Show password"
                    );
                }
            }
        );
    }

    /*
     * Login form
     */
    form.addEventListener(
        "submit",
        async (event) => {

            event.preventDefault();

            ui.clearFormError(
                errorElement
            );

            if (!form.reportValidity()) {
                return;
            }

            const submitButton =
                form.querySelector(
                    'button[type="submit"]'
                );

            const formData =
                new FormData(form);

            const credentials = {
                email:
                    String(
                        formData.get("email") || ""
                    ).trim(),

                password:
                    String(
                        formData.get("password") || ""
                    )
            };

            ui.setButtonLoading(
                submitButton,
                true,
                "Logging in…"
            );

            try {

                const user =
                    await auth.login(
                        credentials
                    );

                if (!user) {
                    throw new Error(
                        "Login succeeded, but the account could not be verified."
                    );
                }

                window.location.assign(
                    getSafeNextPage()
                );

            } catch (error) {

                ui.showFormError(
                    errorElement,
                    error.message ||
                    "Could not log in."
                );

                ui.setButtonLoading(
                    submitButton,
                    false
                );
            }
        }
    );
}
