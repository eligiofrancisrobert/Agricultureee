import { supabase } from '../connection.js';

const FARM_ACTIVITY_ROLES = [
    { id: 'farm_manager', title: 'Farm Manager', description: 'Farm operations and management', icon: '🌱' },
    { id: 'warehouse_officer', title: 'Warehouse Officer', description: 'Farm inventory and equipment', icon: '🏬' },
    { id: 'agricultural_technician', title: 'Agricultural Technician', description: 'Crop monitoring and inspections', icon: '🌾' },
    { id: 'farmer', title: 'Farmer', description: 'Farm activities and harvest records', icon: '🚜' },
    { id: 'buyer', title: 'Buyer', description: 'Buyer orders and transactions', icon: '🛒' },
    { id: 'supplier', title: 'Supplier', description: 'Supplier products and deliveries', icon: '🚚' },
    { id: 'accountant', title: 'Accountant', description: 'Financial and transaction records', icon: '🧮' }
];

const FARM_MANAGER_TABLES = [
    { name: 'farm_manager_assignments', label: 'Farm Manager Assignments', primaryKey: ['farm_id', 'manager_id'] },
    { name: 'farm_fields', label: 'Farm Fields', primaryKey: ['id'] },
    { name: 'farm_plantings', label: 'Farm Plantings', primaryKey: ['id'] },
    { name: 'farm_actions', label: 'Farm Actions', primaryKey: ['action_id'] },
    { name: 'farm_action_completions', label: 'Farm Action Completions', primaryKey: ['completion_id'] },
    { name: 'farm_action_responses', label: 'Farm Action Responses', primaryKey: ['response_id'] },
    { name: 'farm_action_status_history', label: 'Farm Action Status History', primaryKey: ['history_id'] },
    { name: 'farm_action_verifications', label: 'Farm Action Verifications', primaryKey: ['verification_id'] },
    { name: 'farm_action_evidence', label: 'Farm Action Evidence', primaryKey: ['evidence_id'] },
    { name: 'farm_produce_prices', label: 'Farm Produce Prices', primaryKey: ['price_id'] },
    { name: 'crops_catalog', label: 'Crops Catalog', primaryKey: ['crops_id'] }
];

const WAREHOUSE_OFFICER_TABLES = [
    { name: 'warehouse_officer_details', label: 'Warehouse Officer Details', primaryKey: ['staff_id'] },
    { name: 'warehouse_officer_assignments', label: 'Warehouse Officer Assignments', primaryKey: ['assignment_id'] },
    { name: 'warehouse_officer_farm_assignments', label: 'Warehouse Officer Farm Assignments', primaryKey: ['assignment_id'] },
    { name: 'warehouse_tools_inventory', label: 'Warehouse Tools Inventory', primaryKey: ['tool_id'] },
    { name: 'warehouse_equipment_borrow', label: 'Equipment Borrow Records', primaryKey: ['borrow_id'] },
    { name: 'warehouse_equipment_return', label: 'Equipment Return Records', primaryKey: ['return_id'] },
    { name: 'warehouse_equipment_incidents', label: 'Equipment Incidents', primaryKey: ['incident_id'] },
    { name: 'warehouse_fertilizer_used', label: 'Fertilizer Usage Records', primaryKey: ['fertilizer_usage_id'] },
    { name: 'warehouse_pesticide_used', label: 'Pesticide Usage Records', primaryKey: ['pesticide_usage_id'] },
    { name: 'harvested_crops', label: 'Harvested Crops', primaryKey: ['harvest_id'] },
    { name: 'warehouse_produce_inventory', label: 'Warehouse Produce Inventory', primaryKey: ['produce_id'] },
    { name: 'warehouse_produce_harvests', label: 'Produce Harvest Contributions', primaryKey: ['contribution_id'] },
    { name: 'warehouse_buyers', label: 'Warehouse Buyers', primaryKey: ['buyer_id'] },
    { name: 'warehouse_replenishment_requests', label: 'Replenishment Requests', primaryKey: ['request_id'] },
    { name: 'warehouse_sale_item_allocations', label: 'Sale Item Allocations', primaryKey: ['allocation_id'] },
    { name: 'warehouse_sale_items', label: 'Warehouse Sale Items', primaryKey: ['sale_item_id'] },
    { name: 'warehouse_sales', label: 'Warehouse Sales', primaryKey: ['sale_id'] }
];

const AGRICULTURAL_TECHNICIAN_TABLES = [
    { name: 'agricultural_technician_details', label: 'Agricultural Technician Details', primaryKey: ['staff_id'] },
    { name: 'agricultural_technician_farm_assignments', label: 'Agricultural Technician Farm Assignments', primaryKey: ['assignment_id'] },
    { name: 'agricultural_inspections', label: 'Agricultural Inspections', primaryKey: ['inspection_id'] },
    { name: 'agricultural_technician_crop_monitoring', label: 'Agricultural Technician Crop Monitoring', primaryKey: ['monitoring_id'] },
    { name: 'agricultural_reports', label: 'Agricultural Reports', primaryKey: ['report_id'] }
];

const FARMER_TABLES = [
    { name: 'farmer_details', label: 'Farmer Details', primaryKey: ['user_id'] },
    { name: 'farmer_farms', label: 'Farmer Farms', primaryKey: ['id'] },
    { name: 'farmer_farm_assignments', label: 'Farmer Farm Assignments', primaryKey: ['assignment_id'] },
    { name: 'farmer_farm_crops', label: 'Farmer Farm Crops', primaryKey: ['id'] },
    { name: 'farmer_crops', label: 'Farmer Crops', primaryKey: ['user_id', 'product_id'] },
    { name: 'registration_documents', label: 'Registration Documents', primaryKey: ['id'] },
    { name: 'crop_recommendation_completions', label: 'Crop Recommendation Completions', primaryKey: ['completion_id'] }
];

const BUYER_TABLES = [
    { name: 'profiles', label: 'Buyer Profiles', primaryKey: ['id'] },
    { name: 'buyer_details', label: 'Buyer Details', primaryKey: ['user_id'] },
    { name: 'buyer_interests', label: 'Buyer Interests', primaryKey: ['user_id', 'product_id'] },
    { name: 'warehouse_buyers', label: 'Warehouse Buyers', primaryKey: ['buyer_id'] },
    { name: 'buyer_cart_items', label: 'Buyer Cart Items', primaryKey: ['cart_item_id'] },
    { name: 'warehouse_sales', label: 'Buyer Sales', primaryKey: ['sale_id'] }
];

// Supplier tables: primary keys confirmed from database.
const SUPPLIER_TABLES = [
    { name: 'supplier_details', label: 'Supplier Details', primaryKey: ['user_id'] },
    { name: 'supplier_products', label: 'Supplier Products', primaryKey: ['user_id', 'product_id'] },
    { name: 'supplier_product_listings', label: 'Supplier Product Listings', primaryKey: ['product_listing_id'] },
    { name: 'supplier_purchase_orders', label: 'Supplier Purchase Orders', primaryKey: ['order_id'] },
    { name: 'supplier_purchase_order_items', label: 'Supplier Purchase Order Items', primaryKey: ['order_item_id'] },
    { name: 'supplier_deliveries', label: 'Supplier Deliveries', primaryKey: ['delivery_id'] },
    { name: 'supplier_invoices', label: 'Supplier Invoices', primaryKey: ['invoice_id'] },
    { name: 'supplier_invoice_items', label: 'Supplier Invoice Items', primaryKey: ['invoice_item_id'] },
    { name: 'supplier_order_payments', label: 'Supplier Order Payments', primaryKey: ['payment_id'] }
];

const ACCOUNTANT_TABLES = [
    { name: 'accountant_details', label: 'Accountant Details', primaryKey: ['id'] },
    { name: 'accountant_farm_assignments', label: 'Accountant Farm Assignments', primaryKey: ['assignment_id'] }
];

// Tables without admin write access based on supplied RLS evidence.
const READ_ONLY_TABLES = new Set([
    'buyer_details',
    'buyer_interests',
    'buyer_cart_items'
]);

// Supplier tables support editing, soft deletion, restoration, and permanent deletion.
const SUPPLIER_TABLE_NAMES = new Set(
    SUPPLIER_TABLES.map(table => table.name)
);

const SOFT_DELETE_TABLES = [
    // Farm Manager
    'farm_fields',
    'farm_plantings',
    'farm_actions',
    'farm_action_completions',
    'farm_action_responses',
    'farm_action_status_history',
    'farm_action_verifications',
    'farm_action_evidence',
    'farm_produce_prices',
    'crops_catalog',

    // Warehouse Officer
    'warehouse_officer_details',
    'warehouse_officer_assignments',
    'warehouse_officer_farm_assignments',
    'warehouse_tools_inventory',
    'warehouse_equipment_borrow',
    'warehouse_equipment_return',
    'warehouse_equipment_incidents',
    'warehouse_fertilizer_used',
    'warehouse_pesticide_used',
    'harvested_crops',
    'warehouse_produce_inventory',
    'warehouse_produce_harvests',
    'warehouse_buyers',
    'warehouse_replenishment_requests',
    'warehouse_sale_item_allocations',
    'warehouse_sale_items',
    'warehouse_sales',

    // Agricultural Technician
    'agricultural_technician_details',
    'agricultural_technician_farm_assignments',
    'agricultural_inspections',
    'agricultural_technician_crop_monitoring',
    'agricultural_reports',

    // Farmer
    'farmer_details',
    'farmer_farms',
    'farmer_farm_assignments',
    'farmer_farm_crops',
    'farmer_crops',
    'registration_documents',
    'crop_recommendation_completions',

    // Buyer
    'profiles',
    'warehouse_buyers',
    'warehouse_sales',

    // Supplier - all confirmed deleted_at and deleted_by
    'supplier_details',
    'supplier_products',
    'supplier_product_listings',
    'supplier_purchase_orders',
    'supplier_purchase_order_items',
    'supplier_deliveries',
    'supplier_invoices',
    'supplier_invoice_items',
    'supplier_order_payments'
];

const CATALOG_TABLE = 'crops_catalog';
const CARDS_PER_PAGE = 5;
const smallScreen = window.matchMedia('(max-width: 768px)');

let records = {};
let pages = {};
let contentRoot = null;
let activeRole = null;
let activeEdit = null;
let loading = false;
let requestNumber = 0;

let softDeleteViews = Object.fromEntries(
    SOFT_DELETE_TABLES.map(table => [table, 'active'])
);

let nameLookups = {
    profiles: new Map(),
    staff: new Map(),
    farms: new Map(),
    products: new Map(),
    fields: new Map(),
    plantings: new Map(),
    actions: new Map(),
    completions: new Map(),
    tools: new Map(),
    harvests: new Map(),
    produce: new Map(),
    inspections: new Map(),
    monitoring: new Map(),
    suppliers: new Map(),
    supplierOrders: new Map(),
    supplierListings: new Map(),
    supplierInvoices: new Map()
};

smallScreen.addEventListener('change', () => {
    if (
        contentRoot?.isConnected &&
        !loading &&
        contentRoot.querySelector('.farm-activity-table-section')
    ) {
        renderRecords();
    }
});

function addName(map, id, name) {
    if (id && name) map.set(String(id), name);
}

function getFullName(row) {
    return row.full_name ||
        [row.first_name, row.middle_name, row.surname, row.suffix]
            .filter(Boolean)
            .join(' ') ||
        null;
}

async function loadNameLookups() {
    const [
        profilesResult,
        staffResult,
        farmsResult,
        productsResult,
        fieldsResult,
        plantingsResult,
        actionsResult,
        completionsResult,
        toolsResult,
        harvestsResult,
        produceResult,
        inspectionsResult,
        monitoringResult,
        suppliersResult,
        supplierOrdersResult,
        supplierListingsResult,
        supplierInvoicesResult
    ] = await Promise.all([
        supabase.from('profiles').select('id, full_name, first_name, middle_name, surname, suffix'),
        supabase.from('staff_accounts').select('staff_id, user_id, full_name'),
        supabase.from('farmer_farms').select('id, farm_name'),
        supabase.from('products').select('id, product_name'),
        supabase.from('farm_fields').select('id, field_name'),
        supabase.from('farm_plantings').select('id, crop_name, field_id'),
        supabase.from('farm_actions').select('action_id, action_title'),
        supabase.from('farm_action_completions').select('completion_id, action_id'),
        supabase.from('warehouse_tools_inventory').select('tool_id, tool_name'),
        supabase.from('harvested_crops').select('harvest_id, planting_id'),
        supabase.from('warehouse_produce_inventory').select('produce_id, crop_name'),
        supabase.from('agricultural_inspections').select('inspection_id, inspection_type, inspection_date'),
        supabase.from('agricultural_technician_crop_monitoring').select('monitoring_id, growth_stage, monitoring_date'),
        supabase.from('supplier_details').select('user_id, business_name'),
        supabase.from('supplier_purchase_orders').select('order_id, order_number'),
        supabase.from('supplier_product_listings').select('product_listing_id, product_name'),
        supabase.from('supplier_invoices').select('invoice_id, invoice_number')
    ]);

    const results = [
        profilesResult,
        staffResult,
        farmsResult,
        productsResult,
        fieldsResult,
        plantingsResult,
        actionsResult,
        completionsResult,
        toolsResult,
        harvestsResult,
        produceResult,
        inspectionsResult,
        monitoringResult,
        suppliersResult,
        supplierOrdersResult,
        supplierListingsResult,
        supplierInvoicesResult
    ];

    const failed = results.find(result => result.error);
    if (failed) throw failed.error;

    const lookups = {
        profiles: new Map(),
        staff: new Map(),
        farms: new Map(),
        products: new Map(),
        fields: new Map(),
        plantings: new Map(),
        actions: new Map(),
        completions: new Map(),
        tools: new Map(),
        harvests: new Map(),
        produce: new Map(),
        inspections: new Map(),
        monitoring: new Map(),
        suppliers: new Map(),
        supplierOrders: new Map(),
        supplierListings: new Map(),
        supplierInvoices: new Map()
    };

    profilesResult.data.forEach(row => {
        addName(lookups.profiles, row.id, getFullName(row));
    });

    staffResult.data.forEach(row => {
        addName(lookups.staff, row.staff_id, row.full_name);
        addName(lookups.staff, row.user_id, row.full_name);
    });

    farmsResult.data.forEach(row => {
        addName(lookups.farms, row.id, row.farm_name);
    });

    productsResult.data.forEach(row => {
        addName(lookups.products, row.id, row.product_name);
    });

    fieldsResult.data.forEach(row => {
        addName(lookups.fields, row.id, row.field_name);
    });

    plantingsResult.data.forEach(row => {
        addName(
            lookups.plantings,
            row.id,
            row.crop_name || `Planting ${row.id}`
        );
    });

    actionsResult.data.forEach(row => {
        addName(lookups.actions, row.action_id, row.action_title);
    });

    completionsResult.data.forEach(row => {
        const title = lookups.actions.get(String(row.action_id));

        addName(
            lookups.completions,
            row.completion_id,
            title ? `Completion - ${title}` : `Completion ${row.completion_id}`
        );
    });

    toolsResult.data.forEach(row => {
        addName(lookups.tools, row.tool_id, row.tool_name);
    });

    harvestsResult.data.forEach(row => {
        const plantingName = lookups.plantings.get(String(row.planting_id));

        addName(
            lookups.harvests,
            row.harvest_id,
            plantingName ? `Harvest - ${plantingName}` : `Harvest ${row.harvest_id}`
        );
    });

    produceResult.data.forEach(row => {
        addName(
            lookups.produce,
            row.produce_id,
            row.crop_name || `Produce ${row.produce_id}`
        );
    });

    inspectionsResult.data.forEach(row => {
        const date = row.inspection_date
            ? new Date(row.inspection_date).toLocaleDateString()
            : '';

        addName(
            lookups.inspections,
            row.inspection_id,
            [row.inspection_type, date].filter(Boolean).join(' - ') ||
                `Inspection ${row.inspection_id}`
        );
    });

    monitoringResult.data.forEach(row => {
        const date = row.monitoring_date
            ? new Date(row.monitoring_date).toLocaleDateString()
            : '';

        addName(
            lookups.monitoring,
            row.monitoring_id,
            [row.growth_stage, date].filter(Boolean).join(' - ') ||
                `Monitoring ${row.monitoring_id}`
        );
    });

    suppliersResult.data.forEach(row => {
        addName(lookups.suppliers, row.user_id, row.business_name);
    });

    supplierOrdersResult.data.forEach(row => {
        addName(
            lookups.supplierOrders,
            row.order_id,
            row.order_number
        );
    });

    supplierListingsResult.data.forEach(row => {
        addName(
            lookups.supplierListings,
            row.product_listing_id,
            row.product_name
        );
    });

    supplierInvoicesResult.data.forEach(row => {
        addName(
            lookups.supplierInvoices,
            row.invoice_id,
            row.invoice_number
        );
    });

    nameLookups = lookups;
}

function getDisplayValue(column, value) {
    if (value === null || value === undefined) return '—';

    const key = String(value);

    const lookupByColumn = {
        user_id: ['suppliers', 'profiles'],
        supplier_id: ['suppliers', 'profiles'],
        supplier_product_user_id: ['suppliers'],
        manager_id: ['staff', 'profiles'],
        officer_id: ['staff'],
        staff_id: ['staff'],
        warehouse_officer_id: ['staff'],
        claimed_by: ['staff', 'profiles'],
        technician_staff_id: ['staff'],
        farmer_id: ['profiles'],
        buyer_id: ['profiles'],
        borrower_user_id: ['profiles', 'staff'],
        released_by: ['staff', 'profiles'],
        responsible_user_id: ['profiles', 'staff'],
        recorded_by: ['staff', 'profiles'],
        used_by: ['profiles', 'staff'],
        returned_by: ['profiles', 'staff'],
        received_by: ['staff', 'profiles'],
        assigned_by: ['staff', 'profiles'],
        reviewed_by: ['profiles'],
        reviewed_by_staff_id: ['staff'],
        farm_id: ['farms'],
        field_id: ['fields'],
        planting_id: ['plantings'],
        product_id: ['products'],
        tool_id: ['tools'],
        action_id: ['actions'],
        completion_id: ['completions'],
        harvest_id: ['harvests'],
        resubmitted_from_harvest_id: ['harvests'],
        produce_id: ['produce'],
        inspection_id: ['inspections'],
        monitoring_id: ['monitoring'],
        order_id: ['supplierOrders'],
        product_listing_id: ['supplierListings'],
        invoice_id: ['supplierInvoices'],
        updated_by: ['staff', 'profiles'],
        changed_by: ['profiles', 'staff'],
        uploaded_by: ['profiles', 'staff'],
        verified_by: ['profiles', 'staff'],
        municipality_assigned_by: ['profiles', 'staff']
    };

    for (const mapName of lookupByColumn[column] || []) {
        const name = nameLookups[mapName]?.get(key);
        if (name) return name;
    }

    return formatValue(value);
}

function element(tag, className, text) {
    const node = document.createElement(tag);

    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;

    return node;
}

function showMessage(parent, message, isError = false) {
    parent.replaceChildren(
        element(
            'p',
            `farm-activity-message${isError ? ' farm-activity-error' : ''}`,
            message
        )
    );
}

function showModal({
    title,
    message,
    details,
    confirmText = 'OK',
    cancelText,
    danger = false
}) {
    return new Promise(resolve => {
        const modal = element(
            'dialog',
            `farm-activity-modal${danger ? ' danger' : ''}`
        );

        const body = element('div', 'farm-activity-modal-body');
        const heading = element('h3', '', title);

        heading.id = 'farm-activity-modal-title';
        modal.setAttribute('aria-labelledby', heading.id);

        body.append(
            element('span', 'farm-activity-modal-icon', danger ? '⚠️' : 'ℹ️'),
            heading,
            element('p', '', message)
        );

        if (details) {
            body.appendChild(
                element('pre', 'farm-activity-modal-details', details)
            );
        }

        const actions = element('div', 'farm-activity-modal-actions');

        if (cancelText) {
            const cancel = element('button', 'farm-activity-btn', cancelText);

            cancel.type = 'button';
            cancel.autofocus = true;
            cancel.addEventListener('click', () => modal.close());

            actions.appendChild(cancel);
        }

        const confirm = element(
            'button',
            `farm-activity-btn ${danger && cancelText ? 'danger solid' : 'primary'}`,
            confirmText
        );

        confirm.type = 'button';
        confirm.addEventListener('click', () => modal.close('confirm'));

        actions.appendChild(confirm);
        body.appendChild(actions);
        modal.appendChild(body);

        modal.addEventListener('close', () => {
            modal.remove();
            resolve(modal.returnValue === 'confirm');
        });

        document.body.appendChild(modal);
        modal.showModal();
    });
}

function showError(title, message) {
    return showModal({
        title,
        message,
        danger: true
    });
}

function formatValue(value) {
    if (value === null || value === undefined) return '—';
    if (typeof value === 'object') return JSON.stringify(value);
    return String(value);
}

function getPrimaryKey(table, record) {
    return Object.fromEntries(
        table.primaryKey.map(key => [key, record[key]])
    );
}

function isPrimaryKey(table, column) {
    return table.primaryKey.includes(column);
}

function isSoftDeleteTable(table) {
    return SOFT_DELETE_TABLES.includes(table.name);
}

function isDeletedRecord(table, record) {
    if (table.name === CATALOG_TABLE) {
        return record.crops_date_deleted !== null &&
            record.crops_date_deleted !== undefined;
    }

    return record.deleted_at !== null &&
        record.deleted_at !== undefined;
}

function getSoftDeleteColumns(table) {
    return table.name === CATALOG_TABLE
        ? ['crops_date_deleted']
        : ['deleted_at', 'deleted_by'];
}

/*
 * AGRICULTURAL TECHNICIAN FK DEPENDENCY CHECKS
 */
async function getAgriculturalTechnicianDependencies(
    table,
    record,
    includeDeleted = false
) {
    const checks = [];

    const addCheck = async (query, label) => {
        const { count, error } = await query;

        if (error) {
            throw new Error(
                `Unable to verify related ${label.toLowerCase()}: ${error.message}`
            );
        }

        if (count > 0) {
            checks.push({ label, count });
        }
    };

    const activeOnly = query => {
        return includeDeleted
            ? query
            : query.is('deleted_at', null);
    };

    if (table.name === 'agricultural_technician_details') {
        const staffId = record.staff_id;

        await Promise.all([
            addCheck(
                activeOnly(
                    supabase
                        .from('agricultural_technician_farm_assignments')
                        .select('assignment_id', { count: 'exact', head: true })
                        .eq('technician_staff_id', staffId)
                ),
                'Farm Assignments'
            ),

            addCheck(
                activeOnly(
                    supabase
                        .from('agricultural_inspections')
                        .select('inspection_id', { count: 'exact', head: true })
                        .eq('technician_staff_id', staffId)
                ),
                'Inspections'
            ),

            addCheck(
                activeOnly(
                    supabase
                        .from('agricultural_technician_crop_monitoring')
                        .select('monitoring_id', { count: 'exact', head: true })
                        .eq('technician_staff_id', staffId)
                ),
                'Crop Monitoring Records'
            )
        ]);
    }

    if (table.name === 'agricultural_inspections') {
        await addCheck(
            activeOnly(
                supabase
                    .from('agricultural_reports')
                    .select('report_id', { count: 'exact', head: true })
                    .eq('inspection_id', record.inspection_id)
            ),
            'Agricultural Reports'
        );
    }

    return checks;
}

function formatDependencyMessage(dependencies, permanent = false) {
    const details = dependencies
        .map(item => `• ${item.label}: ${item.count} record(s)`)
        .join('\n');

    if (permanent) {
        return (
            'This record cannot be permanently deleted because related records still reference it.\n\n' +
            details +
            '\n\nPermanently delete the dependent records first, then try again.'
        );
    }

    return (
        'This record cannot be moved to Deleted while it has active dependent records.\n\n' +
        details +
        '\n\nMove the related records to Deleted first, then try again.'
    );
}

async function validateAgriculturalTechnicianDelete(
    table,
    record,
    permanent = false
) {
    const isTechnicianTable = table.name.startsWith('agricultural_');

    if (!isTechnicianTable) return;

    const dependencies = await getAgriculturalTechnicianDependencies(
        table,
        record,
        permanent
    );

    if (dependencies.length) {
        throw new Error(
            formatDependencyMessage(dependencies, permanent)
        );
    }
}

/*
 * FARMER FK DEPENDENCY CHECKS
 */
const FARMER_FARM_DEPENDENCIES = [
    { table: 'accountant_farm_assignments', column: 'farm_id', label: 'Accountant Farm Assignments', softDelete: false },
    { table: 'agricultural_inspections', column: 'farm_id', label: 'Agricultural Inspections', softDelete: true },
    { table: 'agricultural_technician_crop_monitoring', column: 'farm_id', label: 'Technician Crop Monitoring', softDelete: true },
    { table: 'agricultural_technician_farm_assignments', column: 'farm_id', label: 'Technician Farm Assignments', softDelete: true },
    { table: 'crop_advisories', column: 'farm_id', label: 'Crop Advisories', softDelete: false },
    { table: 'farm_actions', column: 'farm_id', label: 'Farm Actions', softDelete: true },
    { table: 'farm_fields', column: 'farm_id', label: 'Farm Fields', softDelete: true },
    { table: 'farm_manager_assignments', column: 'farm_id', label: 'Farm Manager Assignments', softDelete: false },
    { table: 'farm_produce_prices', column: 'farm_id', label: 'Farm Produce Prices', softDelete: true },
    { table: 'farmer_farm_assignments', column: 'farm_id', label: 'Farmer Farm Assignments', softDelete: true },
    { table: 'farmer_farm_crops', column: 'farm_id', label: 'Farmer Farm Crops', softDelete: true },
    { table: 'warehouse_officer_assignments', column: 'farm_id', label: 'Warehouse Officer Assignments', softDelete: true },
    { table: 'warehouse_officer_farm_assignments', column: 'farm_id', label: 'Warehouse Officer Farm Assignments', softDelete: true },
    { table: 'warehouse_produce_inventory', column: 'farm_id', label: 'Warehouse Produce Inventory', softDelete: true },
    { table: 'warehouse_replenishment_requests', column: 'farm_id', label: 'Warehouse Replenishment Requests', softDelete: true },
    { table: 'warehouse_sale_items', column: 'farm_id', label: 'Warehouse Sale Items', softDelete: true },
    { table: 'warehouse_tools_inventory', column: 'farm_id', label: 'Warehouse Tools Inventory', softDelete: true }
];

async function getFarmerDependencies(table, record, includeDeleted = false) {
    const dependencies = [];

    const addCheck = async (query, label) => {
        const { count, error } = await query;

        if (error) {
            throw new Error(
                `Unable to verify related ${label.toLowerCase()}: ${error.message}`
            );
        }

        if (count > 0) {
            dependencies.push({ label, count });
        }
    };

    if (table.name === 'farmer_details') {
        let query = supabase
            .from('farmer_crops')
            .select('*', { count: 'exact', head: true })
            .eq('user_id', record.user_id);

        if (!includeDeleted) {
            query = query.is('deleted_at', null);
        }

        await addCheck(query, 'Farmer Crops');
    }

    if (table.name === 'farmer_farms') {
        await Promise.all(
            FARMER_FARM_DEPENDENCIES.map(dependency => {
                let query = supabase
                    .from(dependency.table)
                    .select('*', { count: 'exact', head: true })
                    .eq(dependency.column, record.id);

                if (!includeDeleted && dependency.softDelete) {
                    query = query.is('deleted_at', null);
                }

                return addCheck(query, dependency.label);
            })
        );
    }

    return dependencies;
}

function formatFarmerDependencyMessage(dependencies, permanent = false) {
    const details = dependencies
        .map(item => `• ${item.label}: ${item.count} record(s)`)
        .join('\n');

    if (permanent) {
        return (
            'This Farmer record cannot be permanently deleted because related records still reference it.\n\n' +
            details +
            '\n\nPermanently delete the dependent records first, then try again.'
        );
    }

    return (
        'This Farmer record cannot be moved to Deleted while active related records exist.\n\n' +
        details +
        '\n\nMove the related records to Deleted first, then try again.'
    );
}

async function validateFarmerDelete(table, record, permanent = false) {
    const isFarmerTable = FARMER_TABLES.some(
        farmerTable => farmerTable.name === table.name
    );

    if (!isFarmerTable) return;

    const dependencies = await getFarmerDependencies(
        table,
        record,
        permanent
    );

    if (dependencies.length) {
        throw new Error(
            formatFarmerDependencyMessage(dependencies, permanent)
        );
    }
}

/*
 * BUYER FK DEPENDENCY CHECKS
 */
async function getBuyerDependencies(table, record, includeDeleted = false) {
    const dependencies = [];

    const addCheck = async (query, label) => {
        const { count, error } = await query;

        if (error) {
            throw new Error(
                `Unable to verify related ${label.toLowerCase()}: ${error.message}`
            );
        }

        if (count > 0) {
            dependencies.push({ label, count });
        }
    };

    if (table.name === 'profiles') {
        const buyerId = record.id;

        if (includeDeleted) {
            await Promise.all([
                addCheck(
                    supabase
                        .from('buyer_details')
                        .select('user_id', { count: 'exact', head: true })
                        .eq('user_id', buyerId),
                    'Buyer Details'
                ),

                addCheck(
                    supabase
                        .from('warehouse_buyers')
                        .select('buyer_id', { count: 'exact', head: true })
                        .eq('buyer_id', buyerId),
                    'Warehouse Buyer Records'
                )
            ]);
        } else {
            await addCheck(
                supabase
                    .from('warehouse_buyers')
                    .select('buyer_id', { count: 'exact', head: true })
                    .eq('buyer_id', buyerId)
                    .is('deleted_at', null),
                'Active Warehouse Buyer Records'
            );
        }
    }

    if (table.name === 'warehouse_buyers') {
        const buyerId = record.buyer_id;

        let salesQuery = supabase
            .from('warehouse_sales')
            .select('sale_id', { count: 'exact', head: true })
            .eq('buyer_id', buyerId);

        if (!includeDeleted) {
            salesQuery = salesQuery.is('deleted_at', null);
        }

        const cartQuery = supabase
            .from('buyer_cart_items')
            .select('cart_item_id', { count: 'exact', head: true })
            .eq('buyer_id', buyerId);

        await Promise.all([
            addCheck(
                salesQuery,
                includeDeleted ? 'Buyer Sales' : 'Active Buyer Sales'
            ),
            addCheck(cartQuery, 'Buyer Cart Items')
        ]);
    }

    if (table.name === 'buyer_details' && includeDeleted) {
        await addCheck(
            supabase
                .from('buyer_interests')
                .select('user_id', { count: 'exact', head: true })
                .eq('user_id', record.user_id),
            'Buyer Interests'
        );
    }

    return dependencies;
}

function formatBuyerDependencyMessage(dependencies, permanent = false) {
    const details = dependencies
        .map(item => `• ${item.label}: ${item.count} record(s)`)
        .join('\n');

    if (permanent) {
        return (
            'This Buyer record cannot be permanently deleted because related records still reference it.\n\n' +
            details +
            '\n\nPermanently delete the dependent records first, then try again.'
        );
    }

    return (
        'This Buyer record cannot be moved to Deleted while related active records exist.\n\n' +
        details +
        '\n\nMove the related records to Deleted or clear the related cart items first, then try again.'
    );
}

async function validateBuyerDelete(table, record, permanent = false) {
    const isBuyerTable = BUYER_TABLES.some(
        buyerTable => buyerTable.name === table.name
    );

    if (!isBuyerTable) return;

    const dependencies = await getBuyerDependencies(
        table,
        record,
        permanent
    );

    if (dependencies.length) {
        throw new Error(
            formatBuyerDependencyMessage(dependencies, permanent)
        );
    }
}

function getInputType(column, value) {
    if (typeof value === 'boolean') return 'checkbox';

    if (
        typeof value === 'number' ||
        /^(area_ha|unit_price|harvest_quantity|submission_number|quantity_|available_quantity|reserved_quantity|sold_quantity|tool_quantity|quantity_borrowed|quantity_returned|quantity_usable|quantity_damaged|quantity_affected|quantity_used|total_amount|amount_paid)$/.test(column)
    ) {
        return 'number';
    }

    if (
        /(^|_)(date|created_at|updated_at|assigned_at|submitted_at|responded_at|verified_at|uploaded_at|borrowed_at|returned_at|expected_return_at|confirmed_at|claimed_at|incident_date|application_date|inspection_date|monitoring_date|reviewed_at|unassigned_at)$/.test(column)
    ) {
        if (String(value ?? '').includes('T')) return 'datetime-local';
        return 'date';
    }

    return 'text';
}

function toInputValue(value, type) {
    if (value === null || value === undefined) return '';
    if (type === 'datetime-local') return String(value).slice(0, 16);
    return String(value);
}

function parseInputValue(input, originalValue) {
    if (input.type === 'checkbox') return input.checked;

    const value = input.value;
    if (value === '') return null;

    if (input.type === 'number') {
        const number = Number(value);

        if (!Number.isFinite(number)) {
            throw new Error('Please enter a valid number.');
        }

        return number;
    }

    if (input.type === 'datetime-local') {
        const date = new Date(value);

        if (Number.isNaN(date.getTime())) {
            throw new Error('Please enter a valid date and time.');
        }

        return date.toISOString();
    }

    if (originalValue !== null && typeof originalValue === 'object') {
        try {
            return JSON.parse(value);
        } catch {
            throw new Error('Invalid JSON value.');
        }
    }

    return value;
}

function createRoleCard(role) {
    const button = element('button', 'farm-activity-role-card');

    button.type = 'button';
    button.dataset.role = role.id;
    button.setAttribute('aria-label', `View ${role.title} records`);

    const icon = element('span', 'farm-activity-role-icon', role.icon);
    const info = element('span', 'farm-activity-role-info');

    info.append(
        element('strong', '', role.title),
        element('small', '', role.description)
    );

    button.append(
        icon,
        info,
        element('span', 'farm-activity-role-arrow', '›')
    );

    button.addEventListener('click', () => {
        if (activeRole === role.id) return;

        activeRole = role.id;
        activeEdit = null;
        pages = {};

        softDeleteViews = Object.fromEntries(
            SOFT_DELETE_TABLES.map(table => [table, 'active'])
        );

        contentRoot
            .querySelectorAll('.farm-activity-role-card')
            .forEach(card => {
                card.classList.toggle(
                    'active',
                    card.dataset.role === role.id
                );
            });

        loadRoleRecords();
    });

    return button;
}

function createPageHeader() {
    const heading = element('div', 'farm-activity-heading');

    heading.append(
        element('h2', '', 'Monitor Farm Activities'),
        element(
            'p',
            '',
            'Select a role to view and manage its operational records.'
        )
    );

    return heading;
}

function isEditing(table, record) {
    return activeEdit?.table === table.name &&
        table.primaryKey.every(
            key => String(activeEdit.key[key]) === String(record[key])
        );
}

function getEditor(table, record) {
    activeEdit.node ??= createEditor(table, record);
    return activeEdit.node;
}

function createActionButtons(table, record) {
    const actions = element('div', 'farm-activity-actions');

    if (READ_ONLY_TABLES.has(table.name)) {
        return actions;
    }

    // Supplier records support edit, soft delete, restore, and permanent delete.
    if (SUPPLIER_TABLE_NAMES.has(table.name)) {
        if (isDeletedRecord(table, record)) {
            const restoreButton = element(
                'button',
                'farm-activity-btn primary',
                'Restore'
            );

            restoreButton.type = 'button';
            restoreButton.addEventListener('click', () => {
                restoreRecord(table, record);
            });

            const permanentButton = element(
                'button',
                'farm-activity-btn danger',
                'Permanently Delete'
            );

            permanentButton.type = 'button';
            permanentButton.addEventListener('click', () => {
                permanentlyDeleteRecord(table, record);
            });

            actions.append(restoreButton, permanentButton);
            return actions;
        }

        const editButton = element('button', 'farm-activity-btn', 'Edit');

        editButton.type = 'button';
        editButton.addEventListener('click', () => {
            activeEdit = {
                table: table.name,
                key: getPrimaryKey(table, record)
            };

            renderRecords();
        });

        const deleteButton = element(
            'button',
            'farm-activity-btn danger',
            'Move to Deleted'
        );

        deleteButton.type = 'button';
        deleteButton.addEventListener('click', () => {
            deleteRecord(table, record);
        });

        actions.append(editButton, deleteButton);
        return actions;
    }

    if (isSoftDeleteTable(table) && isDeletedRecord(table, record)) {
        const restoreButton = element(
            'button',
            'farm-activity-btn primary',
            'Restore'
        );

        restoreButton.type = 'button';
        restoreButton.addEventListener('click', () => {
            restoreRecord(table, record);
        });

        const permanentButton = element(
            'button',
            'farm-activity-btn danger',
            'Permanently Delete'
        );

        permanentButton.type = 'button';
        permanentButton.addEventListener('click', () => {
            permanentlyDeleteRecord(table, record);
        });

        actions.append(restoreButton, permanentButton);
        return actions;
    }

    const editButton = element('button', 'farm-activity-btn', 'Edit');

    editButton.type = 'button';
    editButton.addEventListener('click', () => {
        activeEdit = {
            table: table.name,
            key: getPrimaryKey(table, record)
        };

        renderRecords();
    });

    const deleteButton = element(
        'button',
        'farm-activity-btn danger',
        isSoftDeleteTable(table) ? 'Move to Deleted' : 'Delete'
    );

    deleteButton.type = 'button';
    deleteButton.addEventListener('click', () => {
        deleteRecord(table, record);
    });

    actions.append(editButton, deleteButton);

    return actions;
}

function getVisibleColumns(table, record) {
    const hiddenColumns = isSoftDeleteTable(table)
        ? getSoftDeleteColumns(table)
        : [];

    return Object.keys(record).filter(
        column => !hiddenColumns.includes(column)
    );
}

function createDesktopTable(table, rows, columns) {
    const scroll = element('div', 'farm-activity-table-scroll');
    const tableElement = element('table', 'farm-activity-table');
    const thead = document.createElement('thead');
    const headerRow = document.createElement('tr');

    columns.forEach(column => {
        headerRow.appendChild(
            element('th', '', column.replaceAll('_', ' '))
        );
    });

    headerRow.appendChild(element('th', '', 'Actions'));
    thead.appendChild(headerRow);

    const tbody = document.createElement('tbody');

    rows.forEach(record => {
        const row = document.createElement('tr');

        columns.forEach(column => {
            const display = getDisplayValue(column, record[column]);
            const cell = element(
                'td',
                'farm-activity-record-value',
                display
            );

            cell.title = display;
            row.appendChild(cell);
        });

        const actionCell = document.createElement('td');
        actionCell.appendChild(createActionButtons(table, record));

        row.appendChild(actionCell);
        tbody.appendChild(row);

        if (isEditing(table, record)) {
            const editorRow = document.createElement('tr');
            const editorCell = document.createElement('td');

            editorCell.colSpan = columns.length + 1;
            editorCell.appendChild(getEditor(table, record));

            editorRow.appendChild(editorCell);
            tbody.appendChild(editorRow);
        }
    });

    tableElement.append(thead, tbody);
    scroll.appendChild(tableElement);

    return scroll;
}

function createRecordCard(table, record, columns) {
    const card = element('article', 'farm-activity-record-card');
    const list = document.createElement('dl');

    columns.forEach(column => {
        const display = getDisplayValue(column, record[column]);
        const value = element('dd', '', display);

        value.title = display;

        list.append(
            element('dt', '', column.replaceAll('_', ' ')),
            value
        );
    });

    card.append(
        list,
        createActionButtons(table, record)
    );

    if (isEditing(table, record)) {
        card.appendChild(getEditor(table, record));
    }

    return card;
}

function createPager(table, rows, page, totalPages) {
    const pager = element('div', 'farm-activity-pager');

    const createButton = (label, targetPage, disabled) => {
        const button = element('button', 'farm-activity-btn', label);

        button.type = 'button';
        button.disabled = disabled;

        button.addEventListener('click', () => {
            pages[table.name] = targetPage;

            if (activeEdit?.table === table.name) {
                activeEdit = null;
            }

            const current = button.closest('.farm-activity-table-section');
            const next = createTableSection(table, rows);

            current.replaceWith(next);
            next.scrollIntoView({ block: 'start' });
        });

        return button;
    };

    pager.append(
        createButton('‹ Prev', page - 1, page === 1),
        element('span', '', `Page ${page} of ${totalPages}`),
        createButton('Next ›', page + 1, page === totalPages)
    );

    return pager;
}

function createCardList(table, rows, columns) {
    const totalPages = Math.ceil(rows.length / CARDS_PER_PAGE);
    const page = Math.min(pages[table.name] ?? 1, totalPages);

    pages[table.name] = page;

    const start = (page - 1) * CARDS_PER_PAGE;
    const grid = element('div', 'farm-activity-record-grid');

    rows.slice(start, start + CARDS_PER_PAGE).forEach(record => {
        grid.appendChild(createRecordCard(table, record, columns));
    });

    const fragment = document.createDocumentFragment();

    fragment.appendChild(grid);

    if (totalPages > 1) {
        fragment.appendChild(
            createPager(table, rows, page, totalPages)
        );
    }

    return fragment;
}

function createTableSection(table, rows) {
    const section = element('section', 'farm-activity-table-section');
    const heading = element('div', 'farm-activity-table-heading');
    const softDelete = isSoftDeleteTable(table);

    const displayedRows = softDelete
        ? rows.filter(record => {
            return softDeleteViews[table.name] === 'deleted'
                ? isDeletedRecord(table, record)
                : !isDeletedRecord(table, record);
        })
        : rows;

    heading.append(
        element('h4', '', table.label),
        element(
            'span',
            'farm-activity-count',
            `${displayedRows.length} record${displayedRows.length === 1 ? '' : 's'}`
        )
    );

    section.appendChild(heading);

    if (READ_ONLY_TABLES.has(table.name)) {
        section.appendChild(
            element(
                'p',
                'farm-activity-message',
                'Read-only: the current database policies do not provide admin write access for this table.'
            )
        );
    }

    if (SUPPLIER_TABLE_NAMES.has(table.name)) {
        section.appendChild(
            element(
                'p',
                'farm-activity-message',
                'Admin can view, edit, move records to Deleted, restore them, and permanently delete them.'
            )
        );
    }

    if (softDelete) {
        const filter = element('div', 'farm-activity-actions');

        ['active', 'deleted'].forEach(view => {
            const button = element(
                'button',
                `farm-activity-btn${softDeleteViews[table.name] === view ? ' primary' : ''}`,
                view === 'active' ? 'Active' : 'Deleted'
            );

            button.type = 'button';

            button.addEventListener('click', () => {
                if (softDeleteViews[table.name] === view) return;

                softDeleteViews[table.name] = view;
                activeEdit = null;
                pages[table.name] = 1;
                renderRecords();
            });

            filter.appendChild(button);
        });

        section.appendChild(filter);
    }

    if (!displayedRows.length) {
        section.appendChild(
            element(
                'p',
                'farm-activity-message',
                softDelete && softDeleteViews[table.name] === 'deleted'
                    ? `No deleted ${table.label.toLowerCase()} found.`
                    : 'No records found.'
            )
        );

        return section;
    }

    const columns = getVisibleColumns(table, displayedRows[0]);

    section.appendChild(
        smallScreen.matches
            ? createCardList(table, displayedRows, columns)
            : createDesktopTable(table, displayedRows, columns)
    );

    return section;
}

function createEditor(table, record) {
    const editor = element('div', 'farm-activity-editor');
    const inputs = new Map();
    const hiddenColumns = isSoftDeleteTable(table)
        ? getSoftDeleteColumns(table)
        : [];

    Object.entries(record).forEach(([column, value]) => {
        if (hiddenColumns.includes(column)) return;

        const field = element('div', 'farm-activity-editor-field');

        const label = element(
            'label',
            '',
            `${column.replaceAll('_', ' ')}${isPrimaryKey(table, column) ? ' (Primary Key)' : ''}`
        );

        const type = getInputType(column, value);
        let input;

        if (value !== null && typeof value === 'object') {
            input = document.createElement('textarea');
            input.value = JSON.stringify(value, null, 2);
        } else {
            input = document.createElement('input');
            input.type = type;

            if (type === 'checkbox') {
                input.checked = Boolean(value);
            } else {
                input.value = toInputValue(value, type);
            }
        }

        input.disabled = isPrimaryKey(table, column);
        input.dataset.column = column;

        inputs.set(column, {
            input,
            originalValue: value
        });

        field.append(label, input);
        editor.appendChild(field);
    });

    const actions = element('div', 'farm-activity-editor-actions');

    const cancel = element('button', 'farm-activity-btn', 'Cancel');

    cancel.type = 'button';
    cancel.addEventListener('click', () => {
        activeEdit = null;
        renderRecords();
    });

    const save = element(
        'button',
        'farm-activity-btn primary',
        'Save Changes'
    );

    save.type = 'button';

    save.addEventListener('click', async () => {
        save.disabled = true;
        save.textContent = 'Saving...';

        try {
            const updates = {};

            inputs.forEach(({ input, originalValue }, column) => {
                if (isPrimaryKey(table, column)) return;

                updates[column] = parseInputValue(input, originalValue);
            });

            await updateRecord(table, record, updates);

            activeEdit = null;
            await loadRoleRecords();
        } catch (error) {
            await showError(
                'Update failed',
                error.message || 'Failed to update record.'
            );

            save.disabled = false;
            save.textContent = 'Save Changes';
        }
    });

    actions.append(cancel, save);
    editor.appendChild(actions);

    return editor;
}

async function updateRecord(table, record, updates) {
    // Supplier records use the same update flow as other editable tables.
    if (READ_ONLY_TABLES.has(table.name)) {
        throw new Error(
            'This table is read-only because the current RLS policies do not allow admin updates.'
        );
    }

    const { data, error } = await supabase
        .from(table.name)
        .update(updates)
        .match(getPrimaryKey(table, record))
        .select()
        .maybeSingle();

    if (error) {
        console.error(`Update failed: ${table.name}`, error);
        throw error;
    }

    if (!data) {
        throw new Error(
            `No record was updated in ${table.name}. Check the admin permissions and record access.`
        );
    }
}

async function getCurrentUserId() {
    const { data, error } = await supabase.auth.getUser();

    if (error) throw error;

    if (!data?.user?.id) {
        throw new Error('Unable to identify the current admin account.');
    }

    return data.user.id;
}

async function restoreRecord(table, record) {
    // Restore a soft-deleted record.
    const confirmed = await showModal({
        title: 'Restore record?',
        message: `Restore this ${table.label.toLowerCase()} record and return it to Active?`,
        confirmText: 'Restore',
        cancelText: 'Cancel'
    });

    if (!confirmed) return;

    try {
        let query = supabase
            .from(table.name)
            .update(
                table.name === CATALOG_TABLE
                    ? { crops_date_deleted: null }
                    : { deleted_at: null, deleted_by: null }
            )
            .match(getPrimaryKey(table, record));

        query = table.name === CATALOG_TABLE
            ? query.not('crops_date_deleted', 'is', null)
            : query.not('deleted_at', 'is', null);

        const { data, error } = await query.select().maybeSingle();

        if (error) throw error;

        if (!data) {
            throw new Error(
                'No record was restored. Check the admin permissions and record access.'
            );
        }

        activeEdit = null;
        await loadRoleRecords();

    } catch (error) {
        console.error(`Restore failed: ${table.name}`, error);

        await showError(
            'Restore failed',
            error.message || 'Failed to restore record.'
        );
    }
}

async function deleteRecord(table, record) {
    if (READ_ONLY_TABLES.has(table.name)) {
        await showError(
            'Action unavailable',
            'This table is read-only under the current database RLS policies.'
        );
        return;
    }

    const isSupplierTable = SUPPLIER_TABLE_NAMES.has(table.name);

    // Supplier tables must support soft deletion before permanent deletion is available.
    if (isSupplierTable && !isSoftDeleteTable(table)) {
        await showError(
            'Action unavailable',
            'This Supplier table does not support soft deletion.'
        );
        return;
    }

    const softDelete = isSoftDeleteTable(table);
    const isFarmerTable = FARMER_TABLES.some(
        farmerTable => farmerTable.name === table.name
    );
    const isBuyerTable = BUYER_TABLES.some(
        buyerTable => buyerTable.name === table.name
    );

    const identifier = table.primaryKey
        .map(key => `${key}: ${record[key]}`)
        .join('\n');

    const confirmed = await showModal({
        title: softDelete ? 'Move to Deleted?' : 'Delete record?',
        message: softDelete
            ? `This ${table.label.toLowerCase()} record will be moved to Deleted. You can restore it later.`
            : isFarmerTable || isBuyerTable
                ? `This ${table.label.toLowerCase()} record will be permanently deleted. This action cannot be undone. Related records will be checked before deletion.`
                : `Permanently delete this record from ${table.label}? Related records may also be deleted through database CASCADE rules. This action cannot be undone.`,
        details: identifier,
        confirmText: softDelete ? 'Move to Deleted' : 'Delete',
        cancelText: 'Cancel',
        danger: true
    });

    if (!confirmed) return;

    try {
        let result;

        if (softDelete) {
            await validateAgriculturalTechnicianDelete(
                table,
                record,
                false
            );

            await validateFarmerDelete(
                table,
                record,
                false
            );

            await validateBuyerDelete(
                table,
                record,
                false
            );

            const userId = await getCurrentUserId();

            const updates = table.name === CATALOG_TABLE
                ? { crops_date_deleted: new Date().toISOString() }
                : {
                    deleted_at: new Date().toISOString(),
                    deleted_by: userId
                };

            let query = supabase
                .from(table.name)
                .update(updates)
                .match(getPrimaryKey(table, record));

            query = table.name === CATALOG_TABLE
                ? query.is('crops_date_deleted', null)
                : query.is('deleted_at', null);

            result = await query.select();

        } else {
            await validateFarmerDelete(table, record, false);
            await validateBuyerDelete(table, record, false);

            result = await supabase
                .from(table.name)
                .delete()
                .match(getPrimaryKey(table, record))
                .select();
        }

        if (result.error) throw result.error;

        if (!result.data?.length) {
            throw new Error(
                'No record was affected. Check the admin permissions and record access.'
            );
        }

        if (isEditing(table, record)) {
            activeEdit = null;
        }

        await loadRoleRecords();

    } catch (error) {
        console.error(`Delete failed: ${table.name}`, error);

        await showError(
            'Delete failed',
            error.message || 'Failed to delete record.'
        );
    }
}

async function permanentlyDeleteRecord(table, record) {
    // Supplier records can be permanently deleted after they are moved to Deleted.
    if (!isSoftDeleteTable(table) || !isDeletedRecord(table, record)) {
        await showError(
            'Permanent delete unavailable',
            'Only records already in Deleted can be permanently deleted.'
        );
        return;
    }

    if (READ_ONLY_TABLES.has(table.name)) {
        await showError(
            'Action unavailable',
            'This table is read-only under the current database RLS policies.'
        );
        return;
    }

    const identifier = table.primaryKey
        .map(key => `${key}: ${record[key]}`)
        .join('\n');

    const cascadeWarning = table.name === 'farm_actions'
        ? ' WARNING: This will also permanently delete its related completions, responses, and status history through existing CASCADE relationships.'
        : table.name === 'farm_action_completions'
            ? ' WARNING: This will also permanently delete related evidence and verifications through existing CASCADE relationships.'
            : table.name === 'profiles'
                ? ' Buyer profile deletion may affect related buyer details and warehouse buyer records. The dependency checks will run before deletion.'
                : table.name === 'warehouse_buyers'
                    ? ' Related sales and cart records will be checked before deletion.'
                    : '';

    const confirmed = await showModal({
        title: 'Permanently delete?',
        message:
            `This ${table.label.toLowerCase()} record will be permanently removed from the database. This cannot be undone.` +
            cascadeWarning,
        details: identifier,
        confirmText: 'Permanently Delete',
        cancelText: 'Cancel',
        danger: true
    });

    if (!confirmed) return;

    try {
        await validateAgriculturalTechnicianDelete(
            table,
            record,
            true
        );

        await validateFarmerDelete(
            table,
            record,
            true
        );

        await validateBuyerDelete(
            table,
            record,
            true
        );

        const { data, error } = await supabase
            .from(table.name)
            .delete()
            .match(getPrimaryKey(table, record))
            .select();

        if (error) {
            // Fallback in case a reference is hidden by an RLS SELECT policy
            // or is added after the dependency check.
            if (
                table.name === 'supplier_product_listings' &&
                error.code === '23503' &&
                (
                    error.message?.includes('fk_order_items_product_listing') ||
                    error.message?.includes('farm_manager_cart_items_product_listing_id_fkey')
                )
            ) {
                throw new Error(
                    'This Supplier Product Listing cannot be permanently deleted because it is still referenced by Supplier Purchase Order Items or Farm Manager Cart Items. The related transaction and cart records are preserved. Keep this listing in Deleted instead.'
                );
            }

            throw error;
        }

        if (!data?.length) {
            throw new Error(
                'No record was permanently deleted. Check the admin permissions and record access.'
            );
        }

        activeEdit = null;
        await loadRoleRecords();

    } catch (error) {
        console.error(`Permanent delete failed: ${table.name}`, error);

        await showError(
            'Permanent delete failed',
            error.message || 'Failed to permanently delete record.'
        );
    }
}

function getTablesForRole(role) {
    if (role === 'farm_manager') return FARM_MANAGER_TABLES;
    if (role === 'warehouse_officer') return WAREHOUSE_OFFICER_TABLES;

    if (role === 'agricultural_technician') {
        return AGRICULTURAL_TECHNICIAN_TABLES;
    }

    if (role === 'farmer') return FARMER_TABLES;
    if (role === 'buyer') return BUYER_TABLES;
    if (role === 'supplier') return SUPPLIER_TABLES;
    if (role === 'accountant') return ACCOUNTANT_TABLES;

    return [];
}

function getRoleTitle(role) {
    return FARM_ACTIVITY_ROLES.find(item => item.id === role)?.title || role;
}

async function loadRoleRecords() {
    if (!contentRoot || !activeRole) return;

    const currentRequest = ++requestNumber;
    loading = true;

    const recordsSection = contentRoot.querySelector(
        '.farm-activity-records'
    );

    if (!recordsSection) {
        loading = false;
        return;
    }

    const roleTitle = getRoleTitle(activeRole);

    showMessage(
        recordsSection,
        `Loading ${roleTitle} records...`
    );

    const tables = getTablesForRole(activeRole);

    if (!tables.length) {
        showMessage(
            recordsSection,
            `${roleTitle} records will be added next.`
        );

        loading = false;
        return;
    }

    try {
        await loadNameLookups();

        if (currentRequest !== requestNumber) return;

        const results = await Promise.all(
            tables.map(async table => {
                let query = supabase
                    .from(table.name)
                    .select('*');

                if (activeRole === 'buyer' && table.name === 'profiles') {
                    query = query.eq('role', 'buyer');
                }

                const { data, error } = await query.limit(500);

                if (error) {
                    throw new Error(
                        `${table.name}: ${error.message}`
                    );
                }

                return {
                    table,
                    rows: data ?? []
                };
            })
        );

        if (currentRequest !== requestNumber) return;

        records = Object.fromEntries(
            results.map(result => [
                result.table.name,
                result.rows
            ])
        );

        if (activeEdit) {
            delete activeEdit.node;
        }

        loading = false;
        renderRecords();

    } catch (error) {
        if (currentRequest !== requestNumber) return;

        console.error(
            `${roleTitle} records loading failed:`,
            error
        );

        showMessage(
            recordsSection,
            error.message || `Failed to load ${roleTitle} records.`,
            true
        );
    } finally {
        if (currentRequest === requestNumber) {
            loading = false;
        }
    }
}

function renderRecords() {
    if (!contentRoot || !activeRole) return;

    const recordsSection = contentRoot.querySelector(
        '.farm-activity-records'
    );

    if (!recordsSection) return;

    const roleTitle = getRoleTitle(activeRole);
    const tables = getTablesForRole(activeRole);

    if (!tables.length) return;

    const header = element('div', 'farm-activity-records-header');
    const titleGroup = document.createElement('div');

    titleGroup.append(
        element('h3', '', `${roleTitle} Records`),
        element(
            'p',
            '',
            activeRole === 'supplier'
                ? 'View and manage Supplier records, including editing, soft deletion, restoration, and permanent deletion.'
                : `View, edit, and delete ${roleTitle} operational records.`
        )
    );

    const refresh = element(
        'button',
        'farm-activity-btn',
        'Refresh Records'
    );

    refresh.type = 'button';
    refresh.disabled = loading;
    refresh.addEventListener('click', loadRoleRecords);

    header.append(titleGroup, refresh);

    const sections = tables.map(table =>
        createTableSection(
            table,
            records[table.name] ?? []
        )
    );

    recordsSection.replaceChildren(header, ...sections);
}

export async function render(root, ctx) {
    contentRoot = root;
    activeRole = null;
    activeEdit = null;
    records = {};
    pages = {};
    loading = false;
    requestNumber++;

    softDeleteViews = Object.fromEntries(
        SOFT_DELETE_TABLES.map(table => [table, 'active'])
    );

    const page = element('section', 'farm-activity-page');
    const grid = element('div', 'farm-activity-role-grid');

    FARM_ACTIVITY_ROLES.forEach(role => {
        grid.appendChild(createRoleCard(role));
    });

    const recordsSection = element(
        'section',
        'farm-activity-records'
    );

    showMessage(
        recordsSection,
        'Select a role above to view its records.'
    );

    page.append(
        createPageHeader(),
        grid,
        recordsSection
    );

    root.replaceChildren(page);
}

export { FARM_ACTIVITY_ROLES };