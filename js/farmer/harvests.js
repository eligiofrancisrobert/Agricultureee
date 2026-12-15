
import { supabase } from '../connection.js';

// ==========================================
// ELEMENTS
// ==========================================

const farmerNameElement = document.getElementById('farmerName');
const farmerAvatarElement = document.getElementById('farmerAvatar');
const todayLabel = document.getElementById('todayLabel');

const logoutButton = document.getElementById('logoutButton');
const logoutLabel = document.getElementById('logoutLabel');
const themeToggle = document.getElementById('themeToggle');

const harvestForm = document.getElementById('harvestForm');
const plantingSelect = document.getElementById('plantingSelect');
const harvestedDateInput = document.getElementById('harvestedDate');
const harvestQuantityInput = document.getElementById('harvestQuantity');
const harvestUnitInput = document.getElementById('harvestUnit');
const harvestNotesInput = document.getElementById('harvestNotes');

const submitHarvestButton = document.getElementById('submitHarvestButton');
const harvestMessage = document.getElementById('harvestMessage');
const harvestHistoryBody = document.getElementById('harvestHistoryBody');
const rejectedHarvestBody = document.getElementById('rejectedHarvestBody');

// ==========================================
// STATE
// ==========================================

let currentUser = null;
let assignedFarm = null;
let assignedPlantings = [];
let harvestRealtimeChannel = null;
let resubmittingHarvestId = null;

let canViewHarvests = false;
let canCreateHarvest = false;
let canEditHarvest = false;

const permissionCache = new Map();

const THEME_KEY = 'theme';

const PROFILE_BUCKET = 'change-profile';
const PROFILE_SIGNED_URL_TTL = 3600;
const PROFILE_CACHE_TTL = 55 * 60 * 1000;
const PROFILE_CACHE_PREFIX = 'farmer-profile-avatar:';

const FARMER_NAVIGATION_PERMISSIONS = {
    'farmer-dashboard.html': 'dashboard.view',
    'activities.html': 'activities.view',
    'plantings.html': 'plantings.view',
    'recommendations.html': 'recommendations.view',
    'harvest-records.html': 'harvest_records.view'
};

// ==========================================
// THEME
// ==========================================

function readSavedTheme() {
    try {
        return (
            localStorage.getItem(THEME_KEY) ||
            localStorage.getItem('tanikala-theme')
        );
    } catch {
        return null;
    }
}

function applyTheme(theme) {
    document.documentElement.setAttribute(
        'data-theme',
        theme === 'dark' ? 'dark' : 'light'
    );
}

(function initializeTheme() {
    applyTheme(readSavedTheme());

    themeToggle?.addEventListener('click', event => {
        event.stopImmediatePropagation();

        const next =
            document.documentElement.getAttribute('data-theme') === 'dark'
                ? 'light'
                : 'dark';

        applyTheme(next);

        try {
            localStorage.setItem(THEME_KEY, next);
        } catch {
            // Ignore blocked storage.
        }
    });

    window.addEventListener('storage', event => {
        if (
            (event.key === THEME_KEY || event.key === 'tanikala-theme') &&
            event.newValue
        ) {
            applyTheme(event.newValue);
        }
    });
})();

// ==========================================
// HELPERS
// ==========================================

function escapeHTML(value) {
    return String(value ?? '').replace(/[&<>"']/g, character => {
        const entities = {
            '&': '&amp;',
            '<': '&lt;',
            '>': '&gt;',
            '"': '&quot;',
            "'": '&#039;'
        };

        return entities[character];
    });
}

function getLocalDate() {
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');

    return `${year}-${month}-${day}`;
}

function formatDate(dateValue) {
    if (!dateValue) return '—';

    const date = new Date(`${dateValue}T00:00:00`);

    if (Number.isNaN(date.getTime())) return '—';

    return date.toLocaleDateString('en-PH', {
        year: 'numeric',
        month: 'short',
        day: 'numeric'
    });
}

function formatQuantity(quantity, unit) {
    if (quantity === null || quantity === undefined) return '—';

    const formatted = Number(quantity).toLocaleString('en-PH', {
        maximumFractionDigits: 2
    });

    return `${formatted} ${unit || ''}`.trim();
}

function showMessage(message, type = 'success') {
    if (!harvestMessage) return;

    harvestMessage.textContent = message;
    harvestMessage.className = `harvest-message show ${type}`;
}

function clearMessage() {
    if (!harvestMessage) return;

    harvestMessage.textContent = '';
    harvestMessage.className = 'harvest-message';
}

function getStatusLabel(status) {
    const labels = {
        pending: 'Pending',
        in_progress: 'In Progress',
        confirmed: 'Confirmed',
        rejected: 'Rejected'
    };

    return labels[status] || status || 'Unknown';
}

function resetResubmissionState() {
    resubmittingHarvestId = null;

    if (submitHarvestButton) {
        submitHarvestButton.textContent = 'Submit Harvest Record';
    }

    if (plantingSelect) {
        plantingSelect.disabled = false;
    }
}

function hidePermissionsLoading() {
    document.body.classList.remove('permissions-loading');
}

function getFarmerDisplayName(user) {
    return (
        user.user_metadata?.full_name ||
        user.user_metadata?.fullName ||
        user.email?.split('@')[0] ||
        'Farmer'
    );
}

// ==========================================
// FARMER AVATAR
// ==========================================

function getFarmerInitial(name) {
    return String(name || 'Farmer').trim().charAt(0).toUpperCase() || 'F';
}

function renderFarmerAvatar(imageUrl, name) {
    if (!farmerAvatarElement) return;

    const initial = getFarmerInitial(name);

    farmerAvatarElement.replaceChildren();

    if (!imageUrl) {
        farmerAvatarElement.textContent = initial;
        farmerAvatarElement.removeAttribute('data-avatar-loaded');
        return;
    }

    const image = document.createElement('img');

    image.src = imageUrl;
    image.alt = '';
    image.className = 'farmer-avatar-image';
    image.decoding = 'async';
    image.draggable = false;

    Object.assign(image.style, {
        width: '100%',
        height: '100%',
        display: 'block',
        objectFit: 'cover',
        borderRadius: 'inherit'
    });

    image.addEventListener('error', () => {
        image.remove();
        farmerAvatarElement.textContent = initial;
        farmerAvatarElement.removeAttribute('data-avatar-loaded');
    }, { once: true });

    farmerAvatarElement.append(image);
    farmerAvatarElement.setAttribute('data-avatar-loaded', 'true');
}

async function getFarmerAvatarUrl(path, userId) {
    if (!path) return null;

    const cacheKey = `${PROFILE_CACHE_PREFIX}${userId || 'current'}`;

    try {
        const cached = sessionStorage.getItem(cacheKey);

        if (cached) {
            const parsed = JSON.parse(cached);

            if (
                parsed.path === path &&
                parsed.url &&
                parsed.expiresAt > Date.now()
            ) {
                return parsed.url;
            }
        }
    } catch {
        // Ignore unavailable or malformed cache.
    }

    const { data, error } = await supabase.storage
        .from(PROFILE_BUCKET)
        .createSignedUrl(path, PROFILE_SIGNED_URL_TTL);

    if (error || !data?.signedUrl) {
        console.error('Farmer avatar URL error:', error);
        return null;
    }

    try {
        sessionStorage.setItem(
            cacheKey,
            JSON.stringify({
                path,
                url: data.signedUrl,
                expiresAt: Date.now() + PROFILE_CACHE_TTL
            })
        );
    } catch {
        // Ignore blocked storage.
    }

    return data.signedUrl;
}

async function initializeFarmerAvatar(user = currentUser) {
    if (!farmerAvatarElement || !user) return;

    const displayName = getFarmerDisplayName(user);

    renderFarmerAvatar(null, displayName);

    const avatarPath = user.user_metadata?.avatar_path;

    if (!avatarPath) return;

    const imageUrl = await getFarmerAvatarUrl(
        avatarPath,
        user.id
    );

    if (imageUrl) {
        renderFarmerAvatar(imageUrl, displayName);
    }
}

window.refreshFarmerAvatar = async (filePath = null) => {
    try {
        const {
            data: { user },
            error
        } = await supabase.auth.getUser();

        if (error || !user) return;

        currentUser = user;

        const cacheKey = `${PROFILE_CACHE_PREFIX}${user.id}`;

        try {
            sessionStorage.removeItem(cacheKey);
        } catch {
            // Ignore blocked storage.
        }

        const displayName =
            farmerNameElement?.textContent ||
            getFarmerDisplayName(user);

        if (filePath) {
            const imageUrl = await getFarmerAvatarUrl(
                filePath,
                user.id
            );

            renderFarmerAvatar(imageUrl, displayName);
            return;
        }

        await initializeFarmerAvatar(user);
    } catch (error) {
        console.error('Farmer avatar refresh error:', error);
    }
};

// ==========================================
// PERMISSIONS
// ==========================================

async function hasPermission(permissionKey) {
    if (permissionCache.has(permissionKey)) {
        return permissionCache.get(permissionKey);
    }

    try {
        const { data, error } = await supabase.rpc(
            'has_tanikala_permission',
            {
                p_permission_key: permissionKey
            }
        );

        if (error) throw error;

        const allowed = data === true;

        permissionCache.set(permissionKey, allowed);

        return allowed;

    } catch (error) {
        console.error(
            `Permission check failed (${permissionKey}):`,
            error
        );

        permissionCache.set(permissionKey, false);
        return false;
    }
}

async function loadHarvestPermissions() {
    const [
        viewPermission,
        createPermission,
        editPermission
    ] = await Promise.all([
        hasPermission('harvest_records.view'),
        hasPermission('harvest_records.create'),
        hasPermission('harvest_records.edit')
    ]);

    canViewHarvests = viewPermission;
    canCreateHarvest = createPermission;
    canEditHarvest = editPermission;

    return canViewHarvests;
}

async function applyNavigationPermissions() {
    const entries = Object.entries(FARMER_NAVIGATION_PERMISSIONS);

    const results = await Promise.all(
        entries.map(async ([page, permissionKey]) => ({
            page,
            allowed: await hasPermission(permissionKey)
        }))
    );

    const permissionMap = new Map(
        results.map(result => [result.page, result.allowed])
    );

    document.querySelectorAll(
        '.navigation a.nav-link[href], ' +
        '.quick-access a.access-card[href]'
    ).forEach(link => {
        const href = link.getAttribute('href');

        if (!href) return;

        let page;

        try {
            page = new URL(href, window.location.href)
                .pathname
                .split('/')
                .pop()
                .toLowerCase();
        } catch {
            return;
        }

        if (!Object.hasOwn(FARMER_NAVIGATION_PERMISSIONS, page)) {
            return;
        }

        const allowed = permissionMap.get(page) === true;

        link.hidden = !allowed;
        link.style.display = allowed ? '' : 'none';

        if (allowed) {
            link.removeAttribute('aria-hidden');
            link.removeAttribute('tabindex');
        } else {
            link.setAttribute('aria-hidden', 'true');
            link.setAttribute('tabindex', '-1');
        }
    });

    return permissionMap;
}

function configureHarvestForm() {
    if (!harvestForm) return;

    const canUseForm = canCreateHarvest || canEditHarvest;

    harvestForm.hidden = !canUseForm;

    if (!canUseForm) return;

    if (submitHarvestButton) {
        submitHarvestButton.disabled = true;

        submitHarvestButton.textContent = canCreateHarvest
            ? 'Submit Harvest Record'
            : 'Select a rejected record to resubmit';
    }

    if (plantingSelect) {
        plantingSelect.disabled = !canCreateHarvest;
    }
}

function showAccessDenied() {
    if (harvestForm) {
        harvestForm.hidden = true;
    }

    if (harvestHistoryBody) {
        harvestHistoryBody.innerHTML = `
            <tr>
                <td colspan="6" class="harvest-empty">
                    You do not have permission to view harvest records.
                    Please contact your Administrator.
                </td>
            </tr>
        `;
    }

    if (rejectedHarvestBody) {
        rejectedHarvestBody.innerHTML = `
            <tr>
                <td colspan="5" class="harvest-empty">
                    You do not have permission to view harvest records.
                </td>
            </tr>
        `;
    }

    cleanupHarvestRealtime();
}

// ==========================================
// AUTHENTICATION
// ==========================================

async function validateFarmerSession() {
    const {
        data: { user },
        error: authError
    } = await supabase.auth.getUser();

    if (authError || !user) {
        window.location.replace('../../login.html');
        return false;
    }

    const { data: profile, error: profileError } = await supabase
        .from('profiles')
        .select('id, role, status')
        .eq('id', user.id)
        .maybeSingle();

    if (profileError) {
        console.error('Profile loading error:', profileError);
        throw new Error('Unable to verify your Farmer account.');
    }

    if (
        !profile ||
        profile.role !== 'farmer' ||
        !['active', 'approved'].includes(
            String(profile.status || '').toLowerCase()
        )
    ) {
        await supabase.auth.signOut();
        window.location.replace('../../login.html');
        return false;
    }

    currentUser = user;

    return true;
}

// ==========================================
// FARMER PROFILE
// ==========================================

function displayFarmerProfile() {
    if (!currentUser) return;

    const displayName = getFarmerDisplayName(currentUser);

    if (farmerNameElement) {
        farmerNameElement.textContent = displayName;
    }

    initializeFarmerAvatar(currentUser);
}

// ==========================================
// LOAD FARMER'S ASSIGNED FARM
// ==========================================

async function loadAssignedFarm() {
    if (!currentUser) {
        throw new Error('Farmer session is unavailable.');
    }

    const { data, error } = await supabase.rpc(
        'farmer_get_assigned_farm'
    );

    if (error) {
        console.error('Assigned farm RPC error:', error);
        throw new Error('Unable to retrieve your assigned farm.');
    }

    const farm = Array.isArray(data) ? data[0] : data;

    if (!farm) {
        assignedFarm = null;

        throw new Error(
            'You do not have a currently assigned active farm. Please contact your Farm Manager.'
        );
    }

    assignedFarm = {
        id: farm.farm_id,
        farm_name: farm.farm_name,
        farm_location: farm.farm_location
    };

    console.log('Assigned farm:', assignedFarm);

    return assignedFarm;
}

// ==========================================
// LOAD ASSIGNED PLANTINGS
// ==========================================

async function loadAssignedPlantings() {
    if (!canCreateHarvest && !canEditHarvest) return;
    if (!plantingSelect) return;

    plantingSelect.innerHTML = `
        <option value="">Loading assigned farm plantings...</option>
    `;

    plantingSelect.disabled = true;
    assignedPlantings = [];

    try {
        const farm = await loadAssignedFarm();

        const { data: fields, error: fieldsError } = await supabase
            .from('farm_fields')
            .select('id')
            .eq('farm_id', farm.id);

        if (fieldsError) throw fieldsError;

        const fieldIds = (fields || []).map(field => field.id);

        if (fieldIds.length === 0) {
            plantingSelect.innerHTML = `
                <option value="">No fields found in ${escapeHTML(farm.farm_name)}</option>
            `;

            if (submitHarvestButton) {
                submitHarvestButton.disabled = true;
            }

            return;
        }

        const { data: plantings, error: plantingError } = await supabase
            .from('farm_plantings')
            .select(`
                id,
                field_id,
                crop_name,
                expected_harvest_date,
                crop_status,
                activity_status
            `)
            .eq('farmer_id', currentUser.id)
            .in('field_id', fieldIds)
            .eq('crop_status', 'ready')
            .eq('activity_status', 'in_progress')
            .order('expected_harvest_date', { ascending: true });

        if (plantingError) throw plantingError;

        if (!plantings || plantings.length === 0) {
            plantingSelect.innerHTML = `
                <option value="">No ready-to-harvest plantings in ${escapeHTML(farm.farm_name)}</option>
            `;

            if (submitHarvestButton) {
                submitHarvestButton.disabled = true;
            }

            return;
        }

        const plantingIds = plantings.map(planting => planting.id);

        const { data: harvestRecords, error: harvestError } = await supabase
            .from('harvested_crops')
            .select('planting_id, confirmation_status')
            .eq('farmer_id', currentUser.id)
            .in('planting_id', plantingIds);

        if (harvestError) throw harvestError;

        const alreadySubmittedPlantingIds = new Set(
            (harvestRecords || [])
                .filter(record =>
                    record.confirmation_status !== 'rejected'
                )
                .map(record => record.planting_id)
        );

        assignedPlantings = plantings.filter(
            planting => !alreadySubmittedPlantingIds.has(planting.id)
        );

        if (assignedPlantings.length === 0) {
            plantingSelect.innerHTML = `
                <option value="">All ready plantings already have harvest submissions</option>
            `;

            if (submitHarvestButton) {
                submitHarvestButton.disabled = true;
            }

            return;
        }

        plantingSelect.innerHTML = `
            <option value="">Select a ready-to-harvest planting</option>
            ${assignedPlantings.map(planting => `
                <option value="${escapeHTML(planting.id)}">
                    ${escapeHTML(planting.crop_name || 'Unnamed Crop')}
                    ${planting.expected_harvest_date
                ? ` — Expected: ${escapeHTML(formatDate(planting.expected_harvest_date))}`
                : ''
            }
                </option>
            `).join('')}
        `;

        plantingSelect.disabled = false;

        updateSubmitButtonState();

    } catch (error) {
        console.error('Failed to load assigned farm plantings:', error);

        assignedPlantings = [];

        plantingSelect.innerHTML = `
            <option value="">Unable to load assigned farm plantings</option>
        `;

        if (submitHarvestButton) {
            submitHarvestButton.disabled = true;
        }

        showMessage(
            error.message || 'Unable to load your assigned farm plantings. Please try again.',
            'error'
        );
    }
}

function updateSubmitButtonState() {
    if (!submitHarvestButton) return;

    if (resubmittingHarvestId) {
        submitHarvestButton.disabled = !canEditHarvest;
        submitHarvestButton.textContent = 'Resubmit Harvest';
        return;
    }

    submitHarvestButton.disabled =
        !canCreateHarvest || assignedPlantings.length === 0;

    submitHarvestButton.textContent = 'Submit Harvest Record';
}

// ==========================================
// SUBMIT / RESUBMIT HARVEST RECORD
// ==========================================

async function handleHarvestSubmission(event) {
    event.preventDefault();
    clearMessage();

    if (!currentUser) {
        showMessage('Your session has expired. Please log in again.', 'error');
        return;
    }

    const isResubmission = Boolean(resubmittingHarvestId);

    if (isResubmission && !canEditHarvest) {
        showMessage(
            'You do not have permission to edit or resubmit harvest records.',
            'error'
        );
        return;
    }

    if (!isResubmission && !canCreateHarvest) {
        showMessage(
            'You do not have permission to create harvest records.',
            'error'
        );
        return;
    }

    const plantingId = plantingSelect?.value;
    const harvestedDate = harvestedDateInput?.value;
    const quantity = Number(harvestQuantityInput?.value);
    const unit = harvestUnitInput?.value.trim();
    const notes = harvestNotesInput?.value.trim();

    const selectedPlanting = assignedPlantings.find(
        planting => planting.id === plantingId
    );

    if (!selectedPlanting) {
        showMessage('Please select one of your assigned farm plantings.', 'error');
        return;
    }

    if (!harvestedDate) {
        showMessage('Please select the harvest date.', 'error');
        return;
    }

    if (harvestedDate > getLocalDate()) {
        showMessage('Harvest date cannot be in the future.', 'error');
        return;
    }

    if (!Number.isFinite(quantity) || quantity <= 0) {
        showMessage('Please enter a harvest quantity greater than zero.', 'error');
        return;
    }

    if (!unit) {
        showMessage('Please select a harvest unit.', 'error');
        return;
    }

    const targetHarvestId = resubmittingHarvestId;

    if (submitHarvestButton) {
        submitHarvestButton.disabled = true;
        submitHarvestButton.textContent = isResubmission
            ? 'Resubmitting...'
            : 'Submitting...';
    }

    try {
        const harvestRecord = {
            planting_id: selectedPlanting.id,
            harvested_date: harvestedDate,
            harvest_quantity: quantity,
            harvest_unit: unit,
            confirmation_status: 'pending',
            verified_quantity: null,
            verification_notes: null,
            confirmed_at: null,
            notes: notes || null
        };

        if (isResubmission) {
            const result = await supabase
                .from('harvested_crops')
                .update(harvestRecord)
                .eq('harvest_id', targetHarvestId)
                .eq('farmer_id', currentUser.id)
                .eq('confirmation_status', 'rejected')
                .select('harvest_id')
                .maybeSingle();

            if (result.error) throw result.error;

            if (!result.data) {
                throw new Error(
                    'This harvest record is no longer rejected or cannot be updated. Please refresh the page.'
                );
            }
        } else {
            const result = await supabase
                .from('harvested_crops')
                .insert({
                    ...harvestRecord,
                    farmer_id: currentUser.id
                });

            if (result.error) throw result.error;
        }

        resetResubmissionState();

        if (harvestForm) {
            harvestForm.reset();
        }

        showMessage(
            isResubmission
                ? 'Harvest record successfully updated and resubmitted. It is now waiting for Warehouse Officer verification.'
                : 'Harvest record submitted successfully. It is now waiting for Warehouse Officer verification.',
            'success'
        );

        await loadAssignedPlantings();
        await loadHarvestHistory();

    } catch (error) {
        console.error('Harvest submission error:', error);

        showMessage(
            error.message || 'Failed to submit harvest record. Please try again.',
            'error'
        );

    } finally {
        updateSubmitButtonState();
    }
}

// ==========================================
// LOAD HARVEST HISTORY AND REJECTED RECORDS
// ==========================================

async function loadHarvestHistory() {
    if (!currentUser || !canViewHarvests) return;

    const { data: harvestRecords, error } = await supabase
        .from('harvested_crops')
        .select(`
            harvest_id,
            planting_id,
            harvested_date,
            harvest_quantity,
            harvest_unit,
            confirmation_status,
            verified_quantity,
            verification_notes,
            notes,
            created_at,
            confirmed_at
        `)
        .eq('farmer_id', currentUser.id)
        .order('created_at', { ascending: false });

    if (error) {
        console.error('Failed to load harvest history:', error);

        if (harvestHistoryBody) {
            harvestHistoryBody.innerHTML = `
                <tr>
                    <td colspan="6" class="harvest-empty">
                        Unable to load harvest records.
                    </td>
                </tr>
            `;
        }

        if (rejectedHarvestBody) {
            rejectedHarvestBody.innerHTML = `
                <tr>
                    <td colspan="5" class="harvest-empty">
                        Unable to load rejected harvests.
                    </td>
                </tr>
            `;
        }

        return;
    }

    const records = harvestRecords || [];

    if (records.length === 0) {
        if (harvestHistoryBody) {
            harvestHistoryBody.innerHTML = `
                <tr>
                    <td colspan="6" class="harvest-empty">
                        You have not submitted any harvest records yet.
                    </td>
                </tr>
            `;
        }

        if (rejectedHarvestBody) {
            rejectedHarvestBody.innerHTML = `
                <tr>
                    <td colspan="5" class="harvest-empty">
                        No rejected harvest submissions.
                    </td>
                </tr>
            `;
        }

        return;
    }

    const plantingIds = [
        ...new Set(records.map(record => record.planting_id).filter(Boolean))
    ];

    const { data: plantings, error: plantingError } = await supabase
        .from('farm_plantings')
        .select('id, crop_name')
        .in('id', plantingIds);

    if (plantingError) {
        console.error('Failed to load harvest crop names:', plantingError);
    }

    const plantingMap = new Map(
        (plantings || []).map(planting => [
            planting.id,
            planting.crop_name || 'Unnamed Crop'
        ])
    );

    const historyRecords = records.filter(record =>
        record.confirmation_status !== 'rejected'
    );

    if (harvestHistoryBody) {
        if (historyRecords.length === 0) {
            harvestHistoryBody.innerHTML = `
                <tr>
                    <td colspan="6" class="harvest-empty">
                        No active or verified harvest records.
                    </td>
                </tr>
            `;
        } else {
            harvestHistoryBody.innerHTML = historyRecords.map(record => {
                const cropName =
                    plantingMap.get(record.planting_id) || 'Crop record';

                const status = record.confirmation_status || 'pending';

                const verifiedQuantity =
                    status === 'confirmed'
                        ? formatQuantity(
                            record.verified_quantity,
                            record.harvest_unit
                        )
                        : '—';

                const remarks =
                    status === 'confirmed'
                        ? record.verification_notes || '—'
                        : '—';

                return `
                    <tr>
                        <td>${escapeHTML(cropName)}</td>
                        <td>${escapeHTML(formatDate(record.harvested_date))}</td>
                        <td>${escapeHTML(formatQuantity(
                    record.harvest_quantity,
                    record.harvest_unit
                ))}</td>
                        <td>${escapeHTML(verifiedQuantity)}</td>
                        <td>
                            <span class="harvest-status status-${escapeHTML(status)}">
                                ${escapeHTML(getStatusLabel(status))}
                            </span>
                        </td>
                        <td>${escapeHTML(remarks)}</td>
                    </tr>
                `;
            }).join('');
        }
    }

    if (!rejectedHarvestBody) return;

    const rejectedRecords = records.filter(record =>
        record.confirmation_status === 'rejected'
    );

    if (rejectedRecords.length === 0) {
        rejectedHarvestBody.innerHTML = `
            <tr>
                <td colspan="5" class="harvest-empty">
                    No rejected harvests awaiting resubmission.
                </td>
            </tr>
        `;

        return;
    }

    rejectedHarvestBody.innerHTML = rejectedRecords.map(record => {
        const cropName =
            plantingMap.get(record.planting_id) || 'Crop record';

        return `
            <tr>
                <td>${escapeHTML(cropName)}</td>
                <td>${escapeHTML(formatDate(record.harvested_date))}</td>
                <td>${escapeHTML(formatQuantity(
            record.harvest_quantity,
            record.harvest_unit
        ))}</td>
                <td>${escapeHTML(
            record.verification_notes ||
            'No rejection remarks provided.'
        )}</td>
                <td>
                    ${canEditHarvest
                ? `<button
                            type="button"
                            class="harvest-resubmit-btn"
                            data-resubmit-id="${escapeHTML(record.harvest_id)}"
                        >
                            Resubmit
                        </button>`
                : '—'
            }
                </td>
            </tr>
        `;
    }).join('');

    if (!canEditHarvest) return;

    rejectedHarvestBody
        .querySelectorAll('[data-resubmit-id]')
        .forEach(button => {
            button.addEventListener('click', () => {
                if (!canEditHarvest) return;

                const rejectedRecord = rejectedRecords.find(
                    record =>
                        String(record.harvest_id) ===
                        String(button.dataset.resubmitId)
                );

                if (!rejectedRecord) {
                    showMessage(
                        'Unable to find the rejected harvest record.',
                        'error'
                    );
                    return;
                }

                resubmittingHarvestId = rejectedRecord.harvest_id;

                if (plantingSelect) {
                    plantingSelect.innerHTML = `
                        <option value="${escapeHTML(rejectedRecord.planting_id)}">
                            ${escapeHTML(
                        plantingMap.get(rejectedRecord.planting_id) ||
                        'Previously submitted crop'
                    )}
                        </option>
                    `;

                    plantingSelect.value = rejectedRecord.planting_id;
                    plantingSelect.disabled = true;
                }

                if (harvestedDateInput) {
                    harvestedDateInput.value =
                        rejectedRecord.harvested_date || '';
                }

                if (harvestQuantityInput) {
                    harvestQuantityInput.value =
                        rejectedRecord.harvest_quantity ?? '';
                }

                if (harvestUnitInput) {
                    harvestUnitInput.value =
                        rejectedRecord.harvest_unit || '';
                }

                if (harvestNotesInput) {
                    harvestNotesInput.value =
                        rejectedRecord.notes || '';
                }

                if (submitHarvestButton) {
                    submitHarvestButton.disabled = false;
                    submitHarvestButton.textContent = 'Resubmit Harvest';
                }

                showMessage(
                    `Rejection Reason: ${rejectedRecord.verification_notes ||
                    'No reason provided.'
                    } Please correct your details before resubmitting.`,
                    'error'
                );

                harvestForm?.scrollIntoView({
                    behavior: 'smooth',
                    block: 'center'
                });

                harvestQuantityInput?.focus();
            });
        });
}

// ==========================================
// REALTIME HARVEST UPDATES
// ==========================================

function subscribeToHarvestUpdates() {
    if (!currentUser || !canViewHarvests) return;

    if (harvestRealtimeChannel) {
        supabase.removeChannel(harvestRealtimeChannel);
    }

    harvestRealtimeChannel = supabase
        .channel(`farmer-harvests-${currentUser.id}`)
        .on(
            'postgres_changes',
            {
                event: '*',
                schema: 'public',
                table: 'harvested_crops',
                filter: `farmer_id=eq.${currentUser.id}`
            },
            async () => {
                await loadHarvestHistory();
                await loadAssignedPlantings();
            }
        )
        .subscribe(status => {
            if (status === 'CHANNEL_ERROR') {
                console.error('Harvest Realtime subscription failed.');
            }
        });
}

function cleanupHarvestRealtime() {
    if (harvestRealtimeChannel) {
        supabase.removeChannel(harvestRealtimeChannel);
        harvestRealtimeChannel = null;
    }
}

// ==========================================
// LOGOUT
// ==========================================

function initializeLogout() {
    if (!logoutButton) return;

    logoutButton.addEventListener('click', async () => {
        if (logoutLabel) logoutLabel.textContent = 'Logging out...';

        logoutButton.disabled = true;
        cleanupHarvestRealtime();

        const { error } = await supabase.auth.signOut();

        if (error) {
            console.error('Logout error:', error);

            if (logoutLabel) logoutLabel.textContent = 'Log out';

            logoutButton.disabled = false;
            return;
        }

        window.location.replace('../../login.html');
    });
}

// ==========================================
// INITIALIZATION
// ==========================================

async function initializeHarvestPage() {
    document.body.classList.add('permissions-loading');

    try {
        initializeLogout();

        if (todayLabel) {
            todayLabel.textContent = new Date().toLocaleDateString('en-PH', {
                weekday: 'long',
                year: 'numeric',
                month: 'long',
                day: 'numeric'
            });
        }

        if (harvestedDateInput) {
            harvestedDateInput.max = getLocalDate();
        }

        const isValidFarmer = await validateFarmerSession();

        if (!isValidFarmer) return;

        displayFarmerProfile();

        await applyNavigationPermissions();

        const hasViewPermission = await loadHarvestPermissions();

        if (!hasViewPermission) {
            showAccessDenied();
            return;
        }

        configureHarvestForm();

        if (canCreateHarvest || canEditHarvest) {
            await loadAssignedPlantings();
        }

        await loadHarvestHistory();

        subscribeToHarvestUpdates();

        harvestForm?.addEventListener('submit', handleHarvestSubmission);

    } catch (error) {
        console.error('Farmer Harvest Page Initialization Error:', error);

        showMessage(
            error.message || 'Something went wrong while loading the page.',
            'error'
        );

    } finally {
        hidePermissionsLoading();
    }
}

// ==========================================
// CLEANUP
// ==========================================

window.addEventListener('beforeunload', cleanupHarvestRealtime);

initializeHarvestPage();
