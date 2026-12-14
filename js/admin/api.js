
import { supabase } from '../connection.js';

// UI status -> value stored in profiles.status.
const DB_STATUS = {
    active: 'approved',
    pending: 'pending',
    rejected: 'rejected',
    suspended: 'suspended'
};

const ROLES = ['farmer', 'buyer', 'supplier'];

const COLUMNS = [
    'id',
    'full_name',
    'first_name',
    'middle_name',
    'surname',
    'suffix',
    'email',
    'phone',
    'residential_address',
    'role',
    'status',
    'created_at',
    'deleted_at',
    'deleted_by'
].join(', ');

const toUi = (status) =>
    Object.keys(DB_STATUS).find((key) => DB_STATUS[key] === status) ?? status;

const normalize = (profile) => ({
    ...profile,
    name: [
        profile.first_name,
        profile.middle_name,
        profile.surname,
        profile.suffix
    ]
        .filter((part) => String(part ?? '').trim())
        .map((part) => String(part).trim())
        .join(' ') || profile.full_name || profile.email || 'Unnamed',
    role: String(profile.role ?? '').toLowerCase(),
    status: toUi(profile.status),
    joined: profile.created_at
});

// --- Profile fetching -------------------------------------------------------

async function fetchProfiles({ deleted = false } = {}) {
    let query = supabase
        .from('profiles')
        .select(COLUMNS)
        .order('created_at', { ascending: false });

    query = deleted
        ? query.not('deleted_at', 'is', null)
        : query.is('deleted_at', null);

    const { data, error } = await query;

    if (error) throw error;

    return (data ?? [])
        .map(normalize)
        .filter((profile) => ROLES.includes(profile.role));
}

// --- Auth -------------------------------------------------------------------

export async function requireAdmin() {
    try {
        const {
            data: { user },
            error
        } = await supabase.auth.getUser();

        if (error || !user) return false;

        const { data: admin, error: adminError } = await supabase
            .from('admin_users')
            .select('user_id')
            .eq('user_id', user.id)
            .maybeSingle();

        if (adminError) {
            console.error('Admin lookup failed:', adminError);
            return false;
        }

        if (!admin) {
            await supabase.auth.signOut();
            return false;
        }

        return true;
    } catch (err) {
        console.error('Admin verification failed:', err);
        return false;
    }
}

export async function logout() {
    const {
        data: { user },
        error: userError
    } = await supabase.auth.getUser();

    if (userError) throw userError;

    if (user) {
        const { error: auditError } = await supabase.rpc(
            'write_auth_audit',
            {
                p_action: 'logout',
                p_target_user_id: user.id,
                p_old_data: {},
                p_new_data: {
                    event: 'User logged out'
                }
            }
        );

        if (auditError) {
            console.error('Logout audit logging failed:', auditError);
        }
    }

    const { error } = await supabase.auth.signOut();

    if (error) throw error;
}

// --- Users & applications ---------------------------------------------------

export async function listUsers() {
    return fetchProfiles({ deleted: false });
}

export async function listDeletedUsers() {
    return fetchProfiles({ deleted: true });
}

// --- Edit user personal information ----------------------------------------

export async function updateUserPersonalInfo(userId, formData) {
    if (!userId) {
        throw new Error('A valid user ID is required.');
    }

    const firstName = String(formData.first_name ?? '').trim();
    const middleName = String(formData.middle_name ?? '').trim();
    const surname = String(formData.surname ?? '').trim();
    const suffix = String(formData.suffix ?? '').trim();
    const phone = String(formData.phone ?? '').trim();
    const address = String(formData.residential_address ?? '').trim();

    if (!firstName) {
        throw new Error('First name is required.');
    }

    if (!surname) {
        throw new Error('Surname is required.');
    }

    if (phone && !/^[0-9+\-()\s]{7,20}$/.test(phone)) {
        throw new Error('Please enter a valid phone number.');
    }

    const fullName = [
        firstName,
        middleName,
        surname,
        suffix
    ].filter(Boolean).join(' ');

    const { data, error } = await supabase
        .from('profiles')
        .update({
            first_name: firstName,
            middle_name: middleName || null,
            surname,
            suffix: suffix || null,
            full_name: fullName,
            phone: phone || null,
            residential_address: address || null
        })
        .eq('id', userId)
        .is('deleted_at', null)
        .select(COLUMNS)
        .maybeSingle();

    if (error) {
        console.error('Failed to update user personal information:', error);
        throw new Error(
            error.message || 'Could not update personal information.'
        );
    }

    if (!data) {
        throw new Error(
            'User information was not updated. The account may have been deleted or you may not have permission.'
        );
    }

    log('Updated user personal information', userId);

    return normalize(data);
}

// --- Login security / Account lockdown --------------------------------------

export async function listLoginSecurityAccounts() {
    const { data, error } = await supabase.rpc(
        'admin_list_login_security_accounts'
    );

    if (error) {
        console.error('Failed to load login security accounts:', error);
        throw error;
    }

    return data ?? [];
}

export async function unlockLoginAccount(userId) {
    if (!userId) {
        throw new Error('A valid user ID is required.');
    }

    const { data, error } = await supabase.rpc(
        'admin_unlock_login_account',
        {
            p_user_id: userId
        }
    );

    if (error) {
        console.error('Failed to unlock account:', error);
        throw error;
    }

    if (!data?.success) {
        throw new Error(data?.message || 'Account is not locked.');
    }

    return data;
}

// --- Soft deletion ----------------------------------------------------------

export async function softDeleteUser(userId) {
    if (!userId) {
        throw new Error('A valid user ID is required.');
    }

    const { data, error } = await supabase.functions.invoke(
        'admin-delete-user',
        {
            body: { userId }
        }
    );

    if (error) {
        console.error('Soft deletion request failed:', {
            message: error.message,
            context: error.context,
            data
        });

        throw new Error(
            data?.error ||
            error.message ||
            'Failed to soft-delete account.'
        );
    }

    if (!data?.success || !data?.softDeleted) {
        throw new Error(
            data?.error ||
            'The account was not successfully soft-deleted.'
        );
    }

    log('Soft-deleted user', userId);

    return data;
}

// --- Restore soft-deleted account -------------------------------------------

export async function restoreUser(userId) {
    if (!userId) {
        throw new Error('A valid user ID is required.');
    }

    const { data, error } = await supabase
        .from('profiles')
        .update({
            deleted_at: null,
            deleted_by: null,
            status: 'suspended'
        })
        .eq('id', userId)
        .not('deleted_at', 'is', null)
        .select('id')
        .maybeSingle();

    if (error) {
        console.error('Account restoration failed:', error);

        throw new Error(
            error.message ||
            'Could not restore this account.'
        );
    }

    if (!data) {
        throw new Error(
            'Account was not restored. It may no longer be soft-deleted.'
        );
    }

    log('Restored soft-deleted user', userId);

    return data;
}

// --- Account status ---------------------------------------------------------

export async function setUserStatus(user, status, reason = '') {
    if (!user?.id) {
        throw new Error('A valid user ID is required.');
    }

    if (!Object.prototype.hasOwnProperty.call(DB_STATUS, status)) {
        throw new Error('Invalid account status.');
    }

    if (status === 'rejected' && !String(reason).trim()) {
        throw new Error('A rejection reason is required.');
    }

    const { data, error } = await supabase.functions.invoke(
        'admin-decide-application',
        {
            body: {
                userId: user.id,
                status,
                reason: String(reason).trim()
            }
        }
    );

    if (error) {
        throw new Error(
            data?.error ||
            error.message ||
            'Failed to update account status.'
        );
    }

    if (!data?.success) {
        throw new Error(
            data?.error || 'Failed to update account status.'
        );
    }

    log(
        status === 'active'
            ? (user.status === 'suspended'
                ? 'Reactivated user'
                : 'Approved application')
            : status === 'rejected'
                ? 'Rejected application'
                : 'Suspended user',
        user.name
    );

    return {
        ...user,
        status: toUi(data.status ?? DB_STATUS[status] ?? status),
        emailSent: data.emailSent
    };
}

// --- Applicant details (role-specific tables) -------------------------------

export async function getApplicantDetails(app) {
    const role = String(app.role ?? '').toLowerCase();

    if (role === 'farmer') {
        const { data: farms, error } = await supabase
            .from('farmer_farms')
            .select('id, farm_name, farm_location')
            .eq('farmer_id', app.id)
            .order('created_at', { ascending: true });

        if (error) throw error;

        console.log('Applicant ID:', app.id);
        console.log('Farmer farms returned:', farms);

        const result = [];

        for (const farm of farms ?? []) {
            result.push(
                ['Farm name', farm.farm_name],
                ['Farm location', farm.farm_location]
            );

            const { data: crops, error: cropsError } = await supabase
                .from('farmer_farm_crops')
                .select('crop_name')
                .eq('farm_id', farm.id)
                .order('crop_name', { ascending: true });

            if (cropsError) throw cropsError;

            result.push([
                `Crops grown at ${farm.farm_name || 'farm'}`,
                (crops ?? [])
                    .map((crop) => crop.crop_name)
                    .join(', ') || 'None listed'
            ]);
        }

        if (!farms?.length) {
            return [
                ['Farm name', 'None listed'],
                ['Farm location', 'None listed'],
                ['Crops grown', 'None listed']
            ];
        }

        return result;
    }

    const configs = {
        buyer: {
            table: 'buyer_details',
            fields: [
                ['Buyer type', 'buyer_type'],
                ['Business name', 'business_name']
            ],
            linkTable: 'buyer_interests',
            linkLabel: 'Interested products'
        },
        supplier: {
            table: 'supplier_details',
            fields: [
                ['Business name', 'business_name'],
                ['Business address', 'business_address']
            ],
            linkTable: 'supplier_products',
            linkLabel: 'Supplied products'
        }
    };

    const cfg = configs[role];

    if (!cfg) return [];

    const { data, error } = await supabase
        .from(cfg.table)
        .select(cfg.fields.map(([, key]) => key).join(', '))
        .eq('user_id', app.id)
        .maybeSingle();

    if (error) throw error;

    const { data: links, error: linksError } = await supabase
        .from(cfg.linkTable)
        .select('product_id')
        .eq('user_id', app.id);

    if (linksError) throw linksError;

    const productIds = [
        ...new Set(
            (links ?? [])
                .map((item) => item.product_id)
                .filter(Boolean)
        )
    ];

    let productNames = [];

    if (productIds.length) {
        const { data: products, error: productsError } = await supabase
            .from('products')
            .select('id, product_name')
            .in('id', productIds);

        if (productsError) throw productsError;

        productNames = (products ?? []).map(
            (product) => product.product_name
        );
    }

    return [
        ...cfg.fields.map(([label, key]) => [label, data?.[key]]),
        [cfg.linkLabel, productNames.join(', ') || 'None listed']
    ];
}

// --- Registration documents (private, via Edge Function) --------------------

async function review(body) {
    const { data, error } = await supabase.functions.invoke(
        'admin-review-application',
        { body }
    );

    if (error) throw error;
    if (data?.error) throw new Error(data.error);

    return data;
}

export const listDocuments = async (userId) =>
    (await review({ action: 'list', userId }))?.documents ?? [];

export async function getDocumentUrl(documentId) {
    const data = await review({ action: 'view', documentId });

    if (!data?.signedUrl) {
        throw new Error('No document viewing link was returned.');
    }

    return data.signedUrl;
}

// --- Dashboard --------------------------------------------------------------

export async function getStats() {
    const u = await fetchProfiles({ deleted: false });

    const count = (key, value) =>
        u.filter((item) => item[key] === value).length;

    const days = [...Array(7)].map((_, i) => {
        const d = new Date();
        d.setHours(0, 0, 0, 0);
        d.setDate(d.getDate() - (6 - i));
        return d;
    });

    const perDay = (role) => days.map((d) =>
        u.filter((item) =>
            item.role === role &&
            new Date(item.joined).toDateString() === d.toDateString()
        ).length
    );

    return {
        total: u.length,
        pending: count('status', 'pending'),

        byRole: Object.fromEntries(
            ROLES.map((role) => [role, count('role', role)])
        ),

        byStatus: Object.fromEntries(
            Object.keys(DB_STATUS).map((status) => [
                status,
                count('status', status)
            ])
        ),

        approval: ROLES.map((role) => {
            const decided = u.filter(
                (item) => item.role === role && item.status !== 'pending'
            );

            const approved = decided.filter(
                (item) =>
                    item.status === 'active' ||
                    item.status === 'suspended'
            ).length;

            return {
                role,
                decided: decided.length,
                approved,
                rate: decided.length
                    ? Math.round((approved / decided.length) * 100)
                    : 0
            };
        }),

        weekly: {
            labels: days.map((d) =>
                d.toLocaleDateString('en-US', { weekday: 'short' })
            ),
            ...Object.fromEntries(
                ROLES.map((role) => [role, perDay(role)])
            )
        }
    };
}

// --- Audit logs --------------------------------------------------------------

const log = (action, target) => {
    console.info('Audit event:', action, target);
};

// Fetch every row using Supabase range pagination.
async function fetchAllRows(buildQuery, pageSize = 1000) {
    const rows = [];

    for (let from = 0; ; from += pageSize) {
        const to = from + pageSize - 1;

        const { data, error } = await buildQuery()
            .range(from, to);

        if (error) throw error;

        const batch = data ?? [];
        rows.push(...batch);

        if (batch.length < pageSize) break;
    }

    return rows;
}

export async function getLogs() {
    const [auditRows, securityRows] = await Promise.all([
        fetchAllRows(() =>
            supabase
                .from('audit_logs')
                .select(`
                    id,
                    actor_id,
                    action,
                    entity_table,
                    target_user_id,
                    old_data,
                    new_data,
                    created_at
                `)
                .order('created_at', { ascending: false })
                .order('id', { ascending: false })
        ),

        fetchAllRows(() =>
            supabase
                .from('login_security_logs')
                .select(`
                    id,
                    user_id,
                    email,
                    event_type,
                    ip_address,
                    location,
                    device,
                    browser,
                    operating_system,
                    metadata,
                    created_at
                `)
                .order('created_at', { ascending: false })
                .order('id', { ascending: false })
        )
    ]);

    const profileIds = [
        ...new Set([
            ...auditRows.flatMap(row => [
                row.actor_id,
                row.target_user_id
            ]),
            ...securityRows.flatMap(row => [
                row.user_id,
                row.metadata?.admin_user_id
            ])
        ].filter(Boolean))
    ];

    let profiles = [];

    // Fetch profile names in batches to avoid oversized IN queries.
    for (let i = 0; i < profileIds.length; i += 500) {
        const batchIds = profileIds.slice(i, i + 500);

        const { data, error } = await supabase
            .from('profiles')
            .select('id, full_name, email')
            .in('id', batchIds);

        if (error) {
            console.warn(
                'Could not resolve audit profile names:',
                error
            );
            continue;
        }

        profiles.push(...(data ?? []));
    }

    const nameById = new Map(
        profiles.map(profile => [
            profile.id,
            profile.full_name || profile.email || profile.id
        ])
    );

    const adminLogs = auditRows.map(row => ({
        id: `audit-${row.id}`,
        time: row.created_at,

        actor: row.actor_id
            ? nameById.get(row.actor_id) || row.actor_id
            : 'System / Unknown',

        action: row.action,

        target: [
            row.entity_table,
            row.target_user_id
                ? nameById.get(row.target_user_id) ||
                  row.target_user_id
                : null
        ].filter(Boolean).join(' — '),

        old_data: row.old_data,
        new_data: row.new_data,

        ip_address: null,
        location: null,
        device: null,
        browser: null,
        operating_system: null,
        metadata: null
    }));

    const loginLogs = securityRows.map(row => ({
        id: `security-${row.id}`,
        time: row.created_at,

        actor: row.metadata?.admin_user_id
            ? nameById.get(row.metadata.admin_user_id) ||
              row.metadata.admin_user_id
            : 'System / Login Security',

        action: row.event_type,

        target: [
            row.email || 'Unknown account',
            row.user_id
                ? nameById.get(row.user_id) || row.user_id
                : null
        ].filter(Boolean).join(' — '),

        old_data: null,
        new_data: row.metadata,

        ip_address: row.ip_address,
        location: row.location,
        device: row.device,
        browser: row.browser,
        operating_system: row.operating_system,
        metadata: row.metadata
    }));

    return [...adminLogs, ...loginLogs].sort(
        (a, b) =>
            new Date(b.time).getTime() -
            new Date(a.time).getTime()
    );
}
