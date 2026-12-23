const loginForm = document.getElementById("login-form");
const loginMessage = document.getElementById("login-message");
const loginButton = document.getElementById("login-submit");
const passwordInput = loginForm.elements.password;
const passwordToggle = document.getElementById("password-toggle");

passwordToggle.addEventListener("click", () => {
    const showPassword = passwordInput.type === "password";
    passwordInput.type = showPassword ? "text" : "password";
    passwordToggle.setAttribute("aria-pressed", String(showPassword));
    passwordToggle.setAttribute(
        "aria-label",
        showPassword ? "Ocultar contraseña" : "Mostrar contraseña"
    );
});

loginForm.addEventListener("submit", async event => {
    event.preventDefault();
    loginMessage.textContent = "";
    loginButton.disabled = true;

    try {
        await API.login(
            loginForm.elements.username.value,
            loginForm.elements.password.value
        );
        window.location.replace("/");
    } catch (error) {
        loginMessage.textContent =
            error.message || "No se pudo iniciar sesión.";
    } finally {
        loginButton.disabled = false;
    }
});

API.getSession()
    .then(session => {
        if (session.authenticated) {
            window.location.replace("/");
        }
    })
    .catch(error => {
        console.error("Error comprobando la sesión:", error);
        loginMessage.textContent = "No se pudo conectar con LoworkShop.";
    });
