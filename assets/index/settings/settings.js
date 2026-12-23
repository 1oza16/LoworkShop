let rootSettings = null;
let controllerSettings = null;
let profileImageUploader = null;
let profileEmail = "";

function Settings() {
    async function mount(root) {
        rootSettings = root;
        controllerSettings = new AbortController();
        profileImageUploader = createImageUploadModal(
            rootSettings,
            saveProfilePhoto
        );

        rootSettings.querySelector("#settings-edit-profile").addEventListener(
            "click",
            toggleProfileEditing,
            { signal: controllerSettings.signal }
        );
        rootSettings.querySelector("#settings-email-form").addEventListener(
            "submit",
            saveProfileEmail,
            { signal: controllerSettings.signal }
        );
        rootSettings.querySelector("#settings-password-form").addEventListener(
            "submit",
            saveProfilePassword,
            { signal: controllerSettings.signal }
        );
        rootSettings.querySelector("#settings-change-photo").addEventListener(
            "click",
            openProfilePhotoModal,
            { signal: controllerSettings.signal }
        );
        rootSettings.querySelector("#settings-delete-photo").addEventListener(
            "click",
            deleteProfilePhoto,
            { signal: controllerSettings.signal }
        );
        rootSettings.querySelector("#settings-profile-photo-zoom").addEventListener(
            "click",
            openProfilePhotoPreview,
            { signal: controllerSettings.signal }
        );

        await loadUserProfile();
    }

    function unmount() {
        controllerSettings?.abort();
        profileImageUploader?.destroy();
        rootSettings?.querySelector("#settings-password-form").reset();

        controllerSettings = null;
        profileImageUploader = null;
        rootSettings = null;
        profileEmail = "";
    }

    return {
        mount,
        unmount
    };
}

async function loadUserProfile() {
    const session = await API.getSession();
    if (!session.authenticated || !session.user) {
        window.location.replace("/login.html");
        return;
    }

    const user = session.user;
    const photo = rootSettings.querySelector("#settings-profile-photo");
    const photoZoom = rootSettings.querySelector(
        "#settings-profile-photo-zoom"
    );
    photo.addEventListener("error", () => {
        photo.src = "img/icons/user.png";
    }, { once: true });
    photo.src = user.profile_photo || "img/icons/user.png";
    photoZoom.hidden = !Boolean(user.profile_photo);

    rootSettings.querySelector("#settings-user-name").textContent =
        user.name || "Sin nombre";
    rootSettings.querySelector("#settings-user-role").textContent =
        capitalize(user.user_type) || "Sin tipo de perfil";
    profileEmail = user.email || "";
    rootSettings.querySelector("#settings-user-email").textContent =
        profileEmail || "No vinculado";

    const canManagePhoto = API.hasPermission("profile.photo");
    const canChangeEmail = API.hasPermission("profile.email");
    const canChangePassword = API.hasPermission("profile.password");
    const editButton = rootSettings.querySelector("#settings-edit-profile");
    editButton.hidden =
        !canManagePhoto && !canChangeEmail && !canChangePassword;
    rootSettings.querySelector("#settings-profile-photo-actions").hidden = true;
    rootSettings.querySelector("#settings-change-photo").hidden =
        !canManagePhoto;
    rootSettings.querySelector("#settings-delete-photo").hidden =
        !canManagePhoto || !Boolean(user.profile_photo);
    rootSettings.querySelector("#settings-email-form").hidden =
        !canChangeEmail;
    rootSettings.querySelector("#settings-password-form").hidden =
        !canChangePassword;
}

function toggleProfileEditing() {
    const editOptions = rootSettings.querySelector(
        "#settings-profile-edit-options"
    );
    const editButton = rootSettings.querySelector("#settings-edit-profile");
    const isOpening = editOptions.hidden;

    editOptions.hidden = !isOpening;
    rootSettings.querySelector("#settings-profile-photo-actions").hidden =
        !isOpening || !API.hasPermission("profile.photo");
    editButton.textContent = isOpening ? "Cerrar edición" : "Editar perfil";
    editButton.setAttribute("aria-expanded", String(isOpening));

    if (isOpening) {
        rootSettings.querySelector("#settings-email-input").value =
            profileEmail;
    } else {
        rootSettings.querySelector("#settings-password-form").reset();
    }
}

async function saveProfileEmail(event) {
    event.preventDefault();
    const settingsRoot = rootSettings;
    const emailInput = settingsRoot.querySelector("#settings-email-input");
    const submitButton = settingsRoot.querySelector("#settings-email-submit");
    emailInput.value = emailInput.value.trim().toLowerCase();

    if (!emailInput.reportValidity()) {
        return;
    }

    submitButton.disabled = true;
    try {
        const response = await API.updateProfileEmail(emailInput.value);
        if (rootSettings !== settingsRoot) {
            return;
        }
        profileEmail = response.email;
        settingsRoot.querySelector("#settings-user-email").textContent =
            profileEmail;
        emailInput.value = profileEmail;
        toast("Correo electrónico actualizado.");
    } catch (error) {
        console.error("Error actualizando el correo electrónico:", error);
        toast(
            error.message || "No se pudo actualizar el correo electrónico.",
            true
        );
    } finally {
        submitButton.disabled = false;
    }
}

async function saveProfilePassword(event) {
    event.preventDefault();
    const settingsRoot = rootSettings;
    const form = event.currentTarget;
    const newPasswordInput = form.querySelector("#settings-new-password");
    const currentPasswordInput = form.querySelector(
        "#settings-current-password"
    );
    const submitButton = form.querySelector("#settings-password-submit");

    if (!form.reportValidity()) {
        return;
    }

    submitButton.disabled = true;
    try {
        await API.changeProfilePassword(
            currentPasswordInput.value,
            newPasswordInput.value
        );
        if (rootSettings !== settingsRoot) {
            return;
        }
        form.reset();
        toast("Contraseña actualizada.");
    } catch (error) {
        currentPasswordInput.value = "";
        console.error("Error actualizando la contraseña:", error);
        toast(error.message || "No se pudo actualizar la contraseña.", true);
    } finally {
        submitButton.disabled = false;
    }
}

function openProfilePhotoModal() {
    profileImageUploader.open({
        title: "CAMBIAR FOTO DE PERFIL",
        saveLabel: "Guardar foto",
        localButtonLabel: "Añadir archivo local",
        allowUrl: true,
        allowedExtensions: [".jpg", ".jpeg", ".png", ".webp"],
        maxFileBytes: 5 * 1024 * 1024
    });
}

function openProfilePhotoPreview(event) {
    const photo = rootSettings.querySelector("#settings-profile-photo");
    ImagePreview.open(photo.src, "Foto de perfil", event.currentTarget);
}

async function saveProfilePhoto({ image }) {
    const settingsRoot = rootSettings;
    const response = await API.saveProfilePhoto({
        origen: image.source,
        valor: image.value,
        extension: image.extension,
        content_type: image.contentType || ""
    });

    updateProfilePhoto(response.profile_photo, settingsRoot);
    toast("Foto de perfil actualizada.");
    return true;
}

async function deleteProfilePhoto() {
    const confirmed = await showConfirmation(
        "Eliminar foto de perfil",
        "¿Seguro que quieres eliminar tu foto de perfil?"
    );
    if (!confirmed) {
        return;
    }

    try {
        const settingsRoot = rootSettings;
        const response = await API.deleteProfilePhoto();
        updateProfilePhoto(response.profile_photo, settingsRoot);
        settingsRoot.querySelector("#settings-delete-photo").hidden = true;
        toast("Foto de perfil eliminada.");
    } catch (error) {
        console.error("Error eliminando foto de perfil:", error);
        toast(error.message || "No se pudo eliminar la foto de perfil.", true);
    }
}

function updateProfilePhoto(photoUrl, settingsRoot) {
    const imageUrl = photoUrl || "img/icons/user.png";
    if (settingsRoot?.isConnected) {
        settingsRoot.querySelector("#settings-profile-photo").src = imageUrl;
        settingsRoot.querySelector("#settings-profile-photo-zoom").hidden =
            !photoUrl;
        settingsRoot.querySelector("#settings-delete-photo").hidden =
            !photoUrl;
    }

    const headerPhoto = document.getElementById("current-user-avatar");
    if (headerPhoto) {
        headerPhoto.src = imageUrl;
    }
}
