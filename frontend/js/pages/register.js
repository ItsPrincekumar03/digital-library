import { auth } from "../auth.js";
import { ui } from "../ui.js";

export function init() {

    const form =
        document.querySelector(
            "#register-form"
        );

    const errorElement =
        document.querySelector(
            "#form-error"
        );

    if (!form) {
        return;
    }

    const passwordInput =
        document.querySelector("#password");

    const passwordToggle =
        document.querySelector("#password-toggle");

    if (passwordInput && passwordToggle) {
        passwordToggle.addEventListener("click", () => {
            if (passwordInput.type === "password") {
                passwordInput.type = "text";
                passwordToggle.textContent = "🙈";
                passwordToggle.setAttribute("aria-label", "Hide password");
                passwordToggle.setAttribute("aria-pressed", "true");
            } else {
                passwordInput.type = "password";
                passwordToggle.textContent = "👁";
                passwordToggle.setAttribute("aria-label", "Show password");
                passwordToggle.setAttribute("aria-pressed", "false");
            }
        });
    }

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

            const button =
                form.querySelector(
                    'button[type="submit"]'
                );

            const formData =
                new FormData(form);

            /*
             * IMPORTANT:
             *
             * The HTML input is named "name",
             * but the existing backend expects
             * "fullName".
             */
            const details = {

                fullName:
                    String(
                        formData.get("name") || ""
                    ).trim(),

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
                button,
                true,
                "Creating account…"
            );

            try {

                await auth.register(
                    details
                );

                const successCard = document.querySelector("#registration-success-card");
                const emailDisplay = document.querySelector("#registered-email-display");

                if (successCard && emailDisplay) {
                    emailDisplay.textContent = details.email;
                    successCard.style.display = "block";
                    // Hide input fields & submit button
                    const fields = form.querySelectorAll(".form-field, button[type='submit']");
                    fields.forEach(el => el.style.display = "none");
                    ui.showToast("Registration successful! Please verify your Gmail address.", "success");
                } else {
                    ui.showToast(
                        "Registration successful. Please verify your Gmail address before logging in.",
                        "success"
                    );
                    window.location.assign("login.html?registered=true&email=" + encodeURIComponent(details.email));
                }

            } catch (error) {

                ui.showFormError(
                    errorElement,
                    error.message ||
                    "Could not create account."
                );

                ui.setButtonLoading(
                    button,
                    false
                );
            }
        }
    );
}