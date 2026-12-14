import { supabase } from '../connection.js';

const root = document.getElementById('view');

const TABLE = 'crops_catalog';
const PAGE_SIZE = 10;

let crops = [];
let managerId = null;
let searchTerm = '';
let statusFilter = 'active';
let currentPage = 1;
let editingCrop = null;
let busy = false;

let cropPermissions = {
    create: false,
    edit: false,
    delete: false,
};

const $ = (selector) => root?.querySelector(selector);

const escapeHTML = (value = '') =>
    String(value).replace(/[&<>"']/g, (char) => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    })[char]);

const formatDate = (value) => {
    if (!value) return '—';

    const date = new Date(value);

    return Number.isNaN(date.getTime())
        ? '—'
        : date.toLocaleDateString('en-PH', {
            year: 'numeric',
            month: 'short',
            day: 'numeric'
        });
};

function notify(message, type = 'error') {
    const messageBox = $('#cropMessage');

    if (messageBox) {
        messageBox.textContent = message;
        messageBox.className =
            `crop-message ${type === 'error' ? 'crop-error' : 'crop-success'}`;
        messageBox.hidden = false;
        return;
    }

    console[type === 'error' ? 'error' : 'log'](message);
}

function setBusy(value) {
    busy = value;

    root?.querySelectorAll(
        '#addCropButton, #cropForm button[type="submit"]'
    ).forEach((button) => {
        button.disabled = value;
    });
}

// ============================================================
// CONFIRM MODAL
// ============================================================

function confirmModal({
    title,
    message,
    confirmText = 'Confirm',
    cancelText = 'Cancel',
    danger = false
}) {
    return new Promise((resolve) => {
        const previouslyFocused = document.activeElement;
        const overlay = document.createElement('div');
        overlay.className = 'modal-overlay';

        overlay.innerHTML = `
            <div class="modal-box" role="dialog" aria-modal="true"
                aria-labelledby="confirm-modal-title">
                <h3 id="confirm-modal-title">${escapeHTML(title)}</h3>
                <p class="modal-message">${escapeHTML(message)}</p>
                <div class="modal-actions">
                    <button type="button" class="btn ghost" data-result="cancel">
                        ${escapeHTML(cancelText)}
                    </button>
                    <button type="button" class="btn${danger ? ' danger' : ''}"
                        data-result="confirm">
                        ${escapeHTML(confirmText)}
                    </button>
                </div>
            </div>
        `;

        const close = (result) => {
            document.removeEventListener('keydown', onKey);
            overlay.remove();
            previouslyFocused?.focus?.();
            resolve(result);
        };

        const onKey = (event) => {
            if (event.key === 'Escape') close(false);
        };

        overlay.addEventListener('click', (event) => {
            if (event.target === overlay) {
                close(false);
                return;
            }

            const button = event.target.closest('[data-result]');
            if (button) close(button.dataset.result === 'confirm');
        });

        document.addEventListener('keydown', onKey);
        document.body.append(overlay);
        overlay.querySelector('[data-result="confirm"]').focus();
    });
}

// ============================================================
// AUTHENTICATION
// ============================================================

async function getManagerAccount() {
    const {
        data: { user },
        error: authError
    } = await supabase.auth.getUser();

    if (authError) throw authError;

    if (!user) {
        throw new Error('Your session has expired. Please log in again.');
    }

    const { data, error } = await supabase
        .from('staff_accounts')
        .select('staff_id, role_id, status_id')
        .eq('user_id', user.id)
        .maybeSingle();

    if (error) throw error;

    if (!data || data.role_id !== 1 || data.status_id !== 1) {
        throw new Error('An active Farm Manager account is required.');
    }

    return data.staff_id;
}

// ============================================================
// PERMISSIONS
// ============================================================

async function checkPermission(permissionKey) {
    const { data, error } = await supabase.rpc(
        'has_tanikala_permission',
        {
            p_permission_key: permissionKey
        }
    );

    if (error) {
        console.error(
            `Permission check failed: ${permissionKey}`,
            error
        );

        return false;
    }

    return data === true;
}

async function loadCropPermissions() {
    const [create, edit, remove] = await Promise.all([
        checkPermission('crops.create'),
        checkPermission('crops.edit'),
        checkPermission('crops.delete')
    ]);

    cropPermissions = {
        create,
        edit,
        delete: remove
    };
}

// ============================================================
// FILTERING
// ============================================================

function getVisibleCrops() {
    const term = searchTerm.trim().toLowerCase();

    return crops.filter((crop) => {
        const name = (crop.crops_name || '').toLowerCase();
        const description = (crop.crops_description || '').toLowerCase();

        const matchesSearch =
            !term || name.includes(term) || description.includes(term);

        const deleted = Boolean(crop.crops_date_deleted);

        let matchesStatus;

        switch (statusFilter) {
            case 'active':
                matchesStatus = !deleted && crop.is_active;
                break;

            case 'inactive':
                matchesStatus = !deleted && !crop.is_active;
                break;

            case 'deleted':
                matchesStatus = deleted;
                break;

            case 'all':
                matchesStatus = true;
                break;

            default:
                matchesStatus = !deleted && crop.is_active;
        }

        return matchesSearch && matchesStatus;
    });
}

// ============================================================
// STATISTICS
// ============================================================

function renderStats() {
    const stats = $('#cropStats');
    if (!stats) return;

    const active = crops.filter(
        (crop) => !crop.crops_date_deleted && crop.is_active
    ).length;

    const inactive = crops.filter(
        (crop) => !crop.crops_date_deleted && !crop.is_active
    ).length;

    const deleted = crops.filter(
        (crop) => Boolean(crop.crops_date_deleted)
    ).length;

    stats.innerHTML = `
        <div class="crop-stat">
            <div class="crop-stat-label">Active Crops</div>
            <div class="crop-stat-value">${active}</div>
        </div>

        <div class="crop-stat">
            <div class="crop-stat-label">Inactive / Out of Season</div>
            <div class="crop-stat-value">${inactive}</div>
        </div>

        <div class="crop-stat">
            <div class="crop-stat-label">Deleted Crops</div>
            <div class="crop-stat-value">${deleted}</div>
        </div>
    `;
}

// ============================================================
// STATUS AND ACTIONS
// ============================================================

function statusMarkup(crop) {
    if (crop.crops_date_deleted) {
        return '<span class="crop-badge crop-badge-deleted">Deleted</span>';
    }

    if (crop.is_active) {
        return '<span class="crop-badge crop-badge-active">Active</span>';
    }

    return '<span class="crop-badge crop-badge-inactive">Inactive</span>';
}

function actionMarkup(crop) {
    const id = escapeHTML(crop.crops_id);

    if (crop.crops_date_deleted) {
        if (!cropPermissions.delete) return '';

        return `
            <button type="button" class="crop-btn"
                data-action="restore" data-id="${id}">
                Restore
            </button>
        `;
    }

    return `
        ${cropPermissions.edit ? `
            <button type="button" class="crop-btn"
                data-action="edit" data-id="${id}">
                Edit
            </button>

            <button type="button" class="crop-btn"
                data-action="toggle" data-id="${id}">
                ${crop.is_active ? 'Deactivate' : 'Reactivate'}
            </button>
        ` : ''}

        ${cropPermissions.delete ? `
            <button type="button" class="crop-btn crop-btn-danger"
                data-action="delete" data-id="${id}">
                Delete
            </button>
        ` : ''}
    `;
}

// ============================================================
// TABLE
// ============================================================

function renderTable() {
    const tbody = $('#cropTableBody');
    const count = $('#cropCount');
    const pagination = $('#cropPagination');

    if (!tbody || !pagination) return;

    const filtered = getVisibleCrops();
    const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));

    currentPage = Math.min(currentPage, totalPages);

    const start = (currentPage - 1) * PAGE_SIZE;
    const visible = filtered.slice(start, start + PAGE_SIZE);

    if (count) {
        count.textContent = `${filtered.length} crop(s)`;
    }

    if (!visible.length) {
        tbody.innerHTML = `
            <tr>
                <td colspan="4" class="crop-empty">
                    No crops found.
                </td>
            </tr>
        `;
    } else {
        tbody.innerHTML = visible.map((crop) => `
            <tr>
                <td>
                    <div class="crop-name">
                        ${escapeHTML(crop.crops_name)}
                    </div>

                    <div class="crop-desc">
                        ${escapeHTML(crop.crops_description || 'No description')}
                    </div>
                </td>

                <td>${statusMarkup(crop)}</td>

                <td>${formatDate(crop.crops_date_updated)}</td>

                <td>
                    <div class="crop-actions">
                        ${actionMarkup(crop)}
                    </div>
                </td>
            </tr>
        `).join('');
    }

    pagination.innerHTML = `
        <span>Page ${currentPage} of ${totalPages}</span>

        <div class="crop-actions">
            <button type="button" class="crop-btn"
                data-action="previous"
                ${currentPage <= 1 ? 'disabled' : ''}>
                Previous
            </button>

            <button type="button" class="crop-btn"
                data-action="next"
                ${currentPage >= totalPages ? 'disabled' : ''}>
                Next
            </button>
        </div>
    `;
}

// ============================================================
// LOAD CROPS
// ============================================================

async function loadCrops() {
    if (!managerId) {
        throw new Error('Farm Manager account could not be identified.');
    }

    const { data, error } = await supabase
        .from(TABLE)
        .select(`
            crops_id,
            crops_name,
            crops_description,
            crops_date_add,
            crops_date_updated,
            crops_date_deleted,
            is_active,
            farm_manager_id
        `)
        .eq('farm_manager_id', managerId)
        .order('crops_name', { ascending: true });

    if (error) {
        console.error('Failed to load crops:', error);
        throw error;
    }

    crops = data ?? [];

    renderStats();
    renderTable();
}

// ============================================================
// ADD / EDIT MODAL
// ============================================================

async function openModal(crop = null) {
    const requiredPermission = crop ? 'edit' : 'create';

    const allowed = await checkPermission(
        `crops.${requiredPermission}`
    );

    cropPermissions[requiredPermission] = allowed;

    if (!allowed) {
        notify(
            `You do not have permission to ${crop ? 'edit' : 'create'} crops.`,
            'error'
        );

        renderTable();
        return;
    }

    editingCrop = crop;

    const modal = $('#cropModal');
    if (!modal) return;

    modal.hidden = false;

    modal.innerHTML = `
        <div class="crop-modal-backdrop" data-action="backdrop">
            <section class="crop-modal"
                role="dialog"
                aria-modal="true"
                aria-labelledby="cropModalTitle">

                <h2 id="cropModalTitle">
                    ${crop ? 'Edit Crop' : 'Add Crop'}
                </h2>

                <p class="crop-desc">
                    ${crop
            ? 'Update the crop name or description.'
            : 'Add a crop to the central crop catalog.'}
                </p>

                <form id="cropForm">
                    <div class="crop-field">
                        <label for="cropName">Crop Name *</label>

                        <input
                            id="cropName"
                            name="crops_name"
                            maxlength="120"
                            required
                            autocomplete="off"
                            value="${escapeHTML(crop?.crops_name || '')}"
                        >
                    </div>

                    <div class="crop-field">
                        <label for="cropDescription">Description</label>

                        <textarea
                            id="cropDescription"
                            name="crops_description"
                            maxlength="1000"
                            placeholder="Optional crop description..."
                        >${escapeHTML(crop?.crops_description || '')}</textarea>
                    </div>

                    <div id="cropFormError"
                        class="crop-message crop-error" hidden></div>

                    <div class="crop-modal-actions">
                        <button type="button" class="crop-btn"
                            data-action="close-modal">
                            Cancel
                        </button>

                        <button type="submit"
                            class="crop-btn crop-btn-primary">
                            ${crop ? 'Save Changes' : 'Add Crop'}
                        </button>
                    </div>
                </form>
            </section>
        </div>
    `;

    $('#cropName')?.focus();
}

function closeModal() {
    const modal = $('#cropModal');

    if (modal) {
        modal.hidden = true;
        modal.innerHTML = '';
    }

    editingCrop = null;
}

// ============================================================
// SAVE CROP
// ============================================================

async function saveCrop(form) {
    if (busy) return;

    const requiredPermission = editingCrop ? 'edit' : 'create';

    const allowed = await checkPermission(
        `crops.${requiredPermission}`
    );

    cropPermissions[requiredPermission] = allowed;

    if (!allowed) {
        const errorBox = $('#cropFormError');

        if (errorBox) {
            errorBox.textContent =
                `You do not have permission to ${editingCrop ? 'edit' : 'create'} crops.`;

            errorBox.hidden = false;
        }

        renderTable();
        return;
    }

    const name = form.elements.crops_name.value.trim();

    const description =
        form.elements.crops_description.value.trim() || null;

    const errorBox = $('#cropFormError');

    if (!name) {
        errorBox.textContent = 'Crop name is required.';
        errorBox.hidden = false;
        return;
    }

    if (name.length > 120) {
        errorBox.textContent = 'Crop name must not exceed 120 characters.';
        errorBox.hidden = false;
        return;
    }

    setBusy(true);

    try {
        if (editingCrop) {
            const { error } = await supabase
                .from(TABLE)
                .update({
                    crops_name: name,
                    crops_description: description
                })
                .eq('crops_id', editingCrop.crops_id)
                .is('crops_date_deleted', null);

            if (error) throw error;

            notify('Crop updated successfully.', 'success');
        } else {
            const { error } = await supabase
                .from(TABLE)
                .insert({
                    crops_name: name,
                    crops_description: description,
                    farm_manager_id: managerId
                });

            if (error) throw error;

            notify('Crop added successfully.', 'success');
        }

        closeModal();
        await loadCrops();

    } catch (error) {
        console.error('Failed to save crop:', error);

        if (errorBox) {
            errorBox.textContent =
                error.code === '23505'
                    ? 'A crop with this name already exists.'
                    : error.message || 'Unable to save crop.';

            errorBox.hidden = false;
        }

    } finally {
        setBusy(false);
    }
}

// ============================================================
// UPDATE CROP
// ============================================================

async function updateCrop(id, changes, successMessage, permissionAction) {
    if (busy) return;

    const allowed = await checkPermission(
        `crops.${permissionAction}`
    );

    cropPermissions[permissionAction] = allowed;

    if (!allowed) {
        notify(
            `You do not have permission to ${permissionAction} crops.`,
            'error'
        );

        renderTable();
        return;
    }

    setBusy(true);

    try {
        const { error } = await supabase
            .from(TABLE)
            .update(changes)
            .eq('crops_id', id);

        if (error) throw error;

        notify(successMessage, 'success');
        await loadCrops();

    } catch (error) {
        console.error('Failed to update crop:', error);
        notify(error.message || 'Unable to update crop.');

    } finally {
        setBusy(false);
    }
}

// ============================================================
// ROW ACTIONS
// ============================================================

async function handleRowAction(action, id) {
    if (action === 'previous') {
        currentPage = Math.max(1, currentPage - 1);
        renderTable();
        return;
    }

    if (action === 'next') {
        const totalPages = Math.max(
            1,
            Math.ceil(getVisibleCrops().length / PAGE_SIZE)
        );

        currentPage = Math.min(totalPages, currentPage + 1);
        renderTable();
        return;
    }

    const crop = crops.find(
        (item) => String(item.crops_id) === String(id)
    );

    if (!crop) return;

    if (action === 'edit') {
        await openModal(crop);
        return;
    }

    if (action === 'toggle') {
        const activate = !crop.is_active;

        const confirmed = await confirmModal({
            title: activate ? 'Reactivate this crop?' : 'Deactivate this crop?',
            message: activate
                ? `"${crop.crops_name}" will be available again for new plantings.`
                : `"${crop.crops_name}" will no longer be available for new plantings.`,
            confirmText: activate ? 'Reactivate' : 'Deactivate',
            danger: !activate
        });

        if (!confirmed) return;

        await updateCrop(
            crop.crops_id,
            { is_active: activate },
            activate ? 'Crop reactivated.' : 'Crop deactivated.',
            'edit'
        );

        return;
    }

    if (action === 'delete') {
        const confirmed = await confirmModal({
            title: 'Soft-delete this crop?',
            message:
                `"${crop.crops_name}" will be moved to deleted crops.\n\n` +
                'Historical records will be retained.',
            confirmText: 'Soft Delete',
            danger: true
        });

        if (!confirmed) return;

        await updateCrop(
            crop.crops_id,
            {
                crops_date_deleted: new Date().toISOString(),
                is_active: false
            },
            'Crop moved to deleted records.',
            'delete'
        );

        return;
    }

    if (action === 'restore') {
        const confirmed = await confirmModal({
            title: 'Restore this crop?',
            message: `"${crop.crops_name}" will be restored to the catalog and set to Active.`,
            confirmText: 'Restore Crop'
        });

        if (!confirmed) return;

        await updateCrop(
            crop.crops_id,
            {
                crops_date_deleted: null,
                is_active: true
            },
            'Crop restored and activated.',
            'delete'
        );
    }
}

// ============================================================
// EVENT LISTENERS
// ============================================================

function bindEvents() {
    if (root.dataset.cropsBound === 'true') return;

    root.dataset.cropsBound = 'true';

    root.addEventListener('click', async (event) => {
        const actionElement = event.target.closest('[data-action]');

        if (actionElement && root.contains(actionElement)) {
            const action = actionElement.dataset.action;
            const id = actionElement.dataset.id;

            if (action === 'close-modal') {
                closeModal();
                return;
            }

            if (action === 'backdrop' && event.target === actionElement) {
                closeModal();
                return;
            }

            if (action === 'previous' || action === 'next') {
                await handleRowAction(action);
                return;
            }

            if (id) {
                await handleRowAction(action, id);
                return;
            }
        }

        if (event.target.closest('#addCropButton')) {
            await openModal();
        }
    });

    root.addEventListener('submit', async (event) => {
        if (event.target.id !== 'cropForm') return;

        event.preventDefault();
        await saveCrop(event.target);
    });

    root.addEventListener('input', (event) => {
        if (event.target.id === 'cropSearch') {
            searchTerm = event.target.value;
            currentPage = 1;
            renderTable();
        }
    });

    root.addEventListener('change', (event) => {
        if (event.target.id === 'cropStatusFilter') {
            statusFilter = event.target.value;
            currentPage = 1;
            renderTable();
        }
    });

    root.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && !$('#cropModal')?.hidden) {
            closeModal();
        }
    });
}

// ============================================================
// PAGE RENDER
// ============================================================

function renderPage() {
    root.innerHTML = `
        <section class="fm-crops">
            <header class="crops-header">
                <div>
                    <h1 class="crops-title">Crop Catalog</h1>
                    <p class="crops-subtitle">
                        Manage crop types and seasonal availability.
                    </p>
                </div>

                ${cropPermissions.create ? `
                    <button type="button"
                        id="addCropButton"
                        class="crop-btn crop-btn-primary">
                        + Add Crop
                    </button>
                ` : ''}
            </header>

            <div id="cropMessage" class="crop-message" hidden></div>

            <div id="cropStats" class="crop-stats"></div>

            <section class="crop-panel">
                <div class="crop-toolbar">
                    <div class="crop-toolbar-left">
                        <input
                            id="cropSearch"
                            class="crop-search"
                            type="search"
                            placeholder="Search crop name or description..."
                            aria-label="Search crops"
                        >

                        <select
                            id="cropStatusFilter"
                            class="crop-filter"
                            aria-label="Filter crop status">
                            <option value="active">Active crops</option>
                            <option value="inactive">Inactive crops</option>
                            <option value="deleted">Deleted crops</option>
                            <option value="all">All crops</option>
                        </select>
                    </div>

                    <span id="cropCount">0 crops</span>
                </div>

                <div class="crop-table-wrap">
                    <table class="crop-table">
                        <thead>
                            <tr>
                                <th>Crop</th>
                                <th>Status</th>
                                <th>Last Updated</th>
                                <th>Actions</th>
                            </tr>
                        </thead>

                        <tbody id="cropTableBody">
                            <tr>
                                <td colspan="4" class="crop-empty">
                                    Loading crops...
                                </td>
                            </tr>
                        </tbody>
                    </table>
                </div>

                <div id="cropPagination" class="crop-pagination"></div>
            </section>

            <div id="cropModal" hidden></div>
        </section>
    `;
}

// ============================================================
// INITIALIZE
// ============================================================

export async function render(container, ctx) {
    if (!container) {
        console.error('Farm Manager page root #view was not found.');
        return;
    }

    bindEvents();

    try {
        managerId = await getManagerAccount();

        await loadCropPermissions();

        renderPage();

        await loadCrops();

    } catch (error) {
        console.error('Crop catalog initialization failed:', error);
        notify(error.message || 'Unable to initialize the crop catalog.');
    }
}