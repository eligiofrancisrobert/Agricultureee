
import { supabase } from "../connection.js";
import { initializeOnlineIndicator } from "../shared/online-status.js";
import {
    initAccountantPage,
    escapeHtml,
    formatPeso,
    formatDate,
    showToast,
    hasPermission,
    applyPermissionVisibility
} from "./main.js";

const $ = id => document.getElementById(id);

let currentUser = null;
let farmers = [];
let rates = [];
let workLogs = [];
let payrolls = [];
let payments = [];

const today = new Date();
const todayString = [
    today.getFullYear(),
    String(today.getMonth() + 1).padStart(2, "0"),
    String(today.getDate()).padStart(2, "0")
].join("-");

const currentMonth = todayString.slice(0, 7);

function monthStart(month) {
    return `${month}-01`;
}

function monthEnd(month) {
    const [year, monthNumber] = month.split("-").map(Number);
    const lastDay = new Date(year, monthNumber, 0).getDate();

    return `${year}-${String(monthNumber).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
}

function money(value) {
    return formatPeso(Number(value) || 0);
}

function localDate(value) {
    if (!value) return "-";

    const date = new Date(`${value}T00:00:00`);

    return Number.isNaN(date.getTime()) ? "-" : formatDate(date);
}

function setLoading(loading) {
    $("loadingState").hidden = !loading;
    $("wageContent").hidden = loading;
}

function showError(message) {
    const error = $("errorState");
    error.textContent = message;
    error.hidden = false;
}

function hideError() {
    $("errorState").hidden = true;
    $("errorState").textContent = "";
}

function farmerName(id) {
    return farmers.find(farmer => farmer.id === id)?.full_name || "Unknown farmer";
}

function statusLabel(status) {
    const normalized = String(status || "unpaid").toLowerCase();

    return `<span class="status-badge status-${escapeHtml(normalized)}">${escapeHtml(
        normalized.charAt(0).toUpperCase() + normalized.slice(1)
    )}</span>`;
}

function setSelectOptions(select) {
    select.innerHTML =
        '<option value="">Select farmer</option>' +
        farmers.map(farmer =>
            `<option value="${escapeHtml(farmer.id)}">${escapeHtml(farmer.full_name)}</option>`
        ).join("");
}

function getApplicableRate(farmerId, workDate) {
    return rates
        .filter(rate =>
            rate.farmer_id === farmerId &&
            rate.effective_from <= workDate
        )
        .sort((a, b) =>
            b.effective_from.localeCompare(a.effective_from)
        )[0] || null;
}

/* ============================================================
   DATA LOADING
   ============================================================ */

async function loadFarmers() {
    const { data, error } = await supabase
        .from("profiles")
        .select("id, full_name, first_name, middle_name, surname, suffix")
        .eq("role", "farmer")
        .in("status", ["active", "approved"])
        .is("deleted_at", null)
        .order("full_name");

    if (error) throw error;

    farmers = (data || []).map(profile => ({
        ...profile,
        full_name: profile.full_name ||
            [
                profile.first_name,
                profile.middle_name,
                profile.surname,
                profile.suffix
            ].filter(Boolean).join(" ")
    }));
}

async function loadRates() {
    const { data, error } = await supabase
        .from("farmer_wage_rates")
        .select("id, farmer_id, daily_rate, effective_from, created_at")
        .order("effective_from", { ascending: false });

    if (error) throw error;

    rates = data || [];
}

async function loadWorkLogs(month = $("workLogMonth").value || currentMonth) {
    const { data, error } = await supabase
        .from("farmer_work_logs")
        .select("id, farmer_id, work_date, daily_rate, work_description, recorded_by, created_at")
        .gte("work_date", monthStart(month))
        .lte("work_date", monthEnd(month))
        .order("work_date", { ascending: false });

    if (error) throw error;

    workLogs = data || [];
}

async function loadPayrolls(month = $("payrollMonth").value || currentMonth) {
    const { data, error } = await supabase
        .from("farmer_monthly_payroll")
        .select("id, farmer_id, payroll_month, total_workdays, total_earnings, total_paid, remaining_balance, status")
        .eq("payroll_month", monthStart(month))
        .order("created_at", { ascending: false });

    if (error) throw error;

    payrolls = data || [];
}

async function loadPayments() {
    const { data, error } = await supabase
        .from("farmer_salary_payment_history")
        .select("id, payroll_id, farmer_id, amount_received, payment_date, received_by, recorded_by, payment_method, remarks, created_at")
        .order("payment_date", { ascending: false })
        .limit(200);

    if (error) throw error;

    payments = data || [];
}

/* ============================================================
   RENDERING
   ============================================================ */

function renderSummary() {
    const earnings = payrolls.reduce(
        (sum, row) => sum + Number(row.total_earnings || 0),
        0
    );

    const paid = payrolls.reduce(
        (sum, row) => sum + Number(row.total_paid || 0),
        0
    );

    const balance = payrolls.reduce((sum, row) => {
        const remaining = row.remaining_balance == null
            ? Number(row.total_earnings || 0) - Number(row.total_paid || 0)
            : Number(row.remaining_balance);

        return sum + Math.max(0, remaining);
    }, 0);

    $("totalEarnings").textContent = money(earnings);
    $("totalPaid").textContent = money(paid);
    $("totalBalance").textContent = money(balance);
    $("farmerCount").textContent = String(payrolls.length);
}

function renderPayrolls() {
    const body = $("payrollBody");

    if (!payrolls.length) {
        body.innerHTML = "";
        $("payrollEmpty").hidden = false;
        return;
    }

    $("payrollEmpty").hidden = true;

    body.innerHTML = payrolls.map(row => {
        const balance = row.remaining_balance == null
            ? Number(row.total_earnings || 0) - Number(row.total_paid || 0)
            : Number(row.remaining_balance);

        const canPay =
            hasPermission("farmer_wages.manage") &&
            balance > 0 &&
            Number(row.total_earnings) > 0;

        return `
            <tr>
                <td>${escapeHtml(farmerName(row.farmer_id))}</td>
                <td>${Number(row.total_workdays || 0).toLocaleString("en-PH")}</td>
                <td>${money(row.total_earnings)}</td>
                <td>${money(row.total_paid)}</td>
                <td>${money(balance)}</td>
                <td>${statusLabel(row.status)}</td>
                <td>
                    ${canPay
                        ? `<button type="button" class="btn-approve" data-payroll-id="${escapeHtml(row.id)}">Release Payment</button>`
                        : "<span>-</span>"}
                </td>
            </tr>
        `;
    }).join("");

    body.querySelectorAll("[data-payroll-id]").forEach(button => {
        button.addEventListener("click", () => {
            openPaymentDialog(button.dataset.payrollId);
        });
    });
}

function renderWorkLogs() {
    const body = $("workLogBody");

    if (!workLogs.length) {
        body.innerHTML = "";
        $("workLogEmpty").hidden = false;
        return;
    }

    $("workLogEmpty").hidden = true;

    body.innerHTML = workLogs.map(log => `
        <tr>
            <td>${escapeHtml(farmerName(log.farmer_id))}</td>
            <td>${localDate(log.work_date)}</td>
            <td>${money(log.daily_rate)}</td>
            <td>${escapeHtml(log.work_description || "-")}</td>
            <td>${formatDate(log.created_at)}</td>
        </tr>
    `).join("");
}

function renderPayments() {
    const body = $("paymentBody");

    if (!payments.length) {
        body.innerHTML = "";
        $("paymentEmpty").hidden = false;
        return;
    }

    $("paymentEmpty").hidden = true;

    body.innerHTML = payments.map(payment => `
        <tr>
            <td>${escapeHtml(farmerName(payment.farmer_id))}</td>
            <td>${money(payment.amount_received)}</td>
            <td>${formatDate(payment.payment_date)}</td>
            <td>${escapeHtml(farmerName(payment.received_by))}</td>
            <td>${escapeHtml(payment.payment_method || "Cash")}</td>
            <td>${escapeHtml(payment.remarks || "-")}</td>
        </tr>
    `).join("");
}

function renderAll() {
    renderSummary();
    renderPayrolls();
    renderWorkLogs();
    renderPayments();
    applyPermissionVisibility();
}

/* ============================================================
   RELOAD
   ============================================================ */

async function reloadCurrentData() {
    await Promise.all([
        loadRates(),
        loadWorkLogs(),
        loadPayrolls(),
        loadPayments()
    ]);

    renderAll();
}

async function refreshAll() {
    hideError();
    setLoading(true);

    try {
        await Promise.all([
            loadFarmers(),
            loadRates(),
            loadWorkLogs(),
            loadPayrolls(),
            loadPayments()
        ]);

        renderAll();
    } catch (error) {
        console.error("Farmer wage loading failed:", error);
        showError(error.message || "Unable to load farmer wage records.");
    } finally {
        setLoading(false);
    }
}

/* ============================================================
   DAILY WAGE RATE
   ============================================================ */

async function saveDailyRate(event) {
    event.preventDefault();

    if (!hasPermission("farmer_wages.manage")) {
        showToast("You do not have permission to manage farmer wages.", "error");
        return;
    }

    const farmerId = $("rateFarmer").value;
    const dailyRate = Number($("dailyRate").value);
    const effectiveFrom = $("rateEffectiveDate").value;

    if (
        !farmerId ||
        !effectiveFrom ||
        !Number.isFinite(dailyRate) ||
        dailyRate <= 0
    ) {
        showToast("Enter a valid farmer, daily wage, and effective date.", "error");
        return;
    }

    const button = $("rateForm").querySelector('[type="submit"]');

    if (button.disabled) return;

    button.disabled = true;

    try {
        const { error } = await supabase
            .from("farmer_wage_rates")
            .insert({
                farmer_id: farmerId,
                daily_rate: dailyRate,
                effective_from: effectiveFrom
            });

        if (error) throw error;

        $("rateForm").reset();
        $("rateEffectiveDate").value = todayString;

        await loadRates();
        updateRatePreview();

        showToast("Farmer daily wage saved.");
    } catch (error) {
        console.error("Saving wage rate failed:", error);
        showToast(error.message || "Unable to save daily wage.", "error");
    } finally {
        button.disabled = false;
    }
}

/* ============================================================
   RECORD FARMER WORKDAY
   ============================================================ */

async function saveWorkday(event) {
    event.preventDefault();

    if (!hasPermission("farmer_wages.manage")) {
        showToast("You do not have permission to manage farmer wages.", "error");
        return;
    }

    const farmerId = $("workFarmer").value;
    const workDate = $("workDate").value;
    const description = $("workDescription").value.trim();

    if (!farmerId || !workDate) {
        showToast("Select a farmer and work date.", "error");
        return;
    }

    const rate = getApplicableRate(farmerId, workDate);

    if (!rate) {
        showToast(
            "No daily wage rate is set for this farmer on the selected date.",
            "error"
        );
        return;
    }

    const button = $("workLogForm").querySelector('[type="submit"]');

    if (button.disabled) return;

    button.disabled = true;

    try {
        const { error } = await supabase
            .from("farmer_work_logs")
            .insert({
                farmer_id: farmerId,
                work_date: workDate,
                daily_rate: Number(rate.daily_rate),
                work_description: description || null,
                recorded_by: currentUser.id
            });

        if (error) {
            if (error.code === "23505") {
                throw new Error(
                    "A workday has already been recorded for this farmer on that date."
                );
            }

            throw error;
        }

        $("workLogForm").reset();
        $("workDate").value = todayString;
        $("workRatePreview").textContent =
            "Daily rate: Select a farmer and work date.";

        $("workLogMonth").value = workDate.slice(0, 7);
        $("payrollMonth").value = workDate.slice(0, 7);

        await reloadCurrentData();

        showToast("Farmer workday recorded.");
    } catch (error) {
        console.error("Saving workday failed:", error);
        showToast(error.message || "Unable to record workday.", "error");
    } finally {
        button.disabled = false;
    }
}

function updateRatePreview() {
    const farmerId = $("workFarmer").value;
    const workDate = $("workDate").value;

    if (!farmerId || !workDate) {
        $("workRatePreview").textContent =
            "Daily rate: Select a farmer and work date.";
        return;
    }

    const rate = getApplicableRate(farmerId, workDate);

    $("workRatePreview").textContent = rate
        ? `Applicable daily rate: ${money(rate.daily_rate)}`
        : "No wage rate is configured for this farmer on this date.";
}

/* ============================================================
   GENERATE MONTHLY PAYROLL
   ============================================================ */

async function generatePayroll() {
    if (!hasPermission("farmer_wages.manage")) {
        showToast("You do not have permission to generate payroll.", "error");
        return;
    }

    const month = $("payrollMonth").value;

    if (!month) {
        showToast("Select a payroll month.", "error");
        return;
    }

    const button = $("generatePayrollBtn");

    if (button.disabled) return;

    button.disabled = true;
    button.textContent = "Generating...";

    try {
        const { data: logs, error: logError } = await supabase
            .from("farmer_work_logs")
            .select("farmer_id, work_date, daily_rate")
            .gte("work_date", monthStart(month))
            .lte("work_date", monthEnd(month));

        if (logError) throw logError;

        const grouped = new Map();

        for (const log of logs || []) {
            const current = grouped.get(log.farmer_id) || {
                total_workdays: 0,
                total_earnings: 0
            };

            current.total_workdays += 1;
            current.total_earnings += Number(log.daily_rate || 0);

            grouped.set(log.farmer_id, current);
        }

        if (!grouped.size) {
            showToast(
                "No recorded workdays found for the selected month.",
                "error"
            );
            return;
        }

        const { data: existingRows, error: existingError } = await supabase
            .from("farmer_monthly_payroll")
            .select("id, farmer_id, total_paid")
            .eq("payroll_month", monthStart(month));

        if (existingError) throw existingError;

        const existingByFarmer = new Map(
            (existingRows || []).map(row => [row.farmer_id, row])
        );

        for (const [farmerId, totals] of grouped) {
            const existing = existingByFarmer.get(farmerId);
            const paid = Number(existing?.total_paid || 0);
            const earnings = Number(totals.total_earnings.toFixed(2));

            if (paid > earnings) {
                throw new Error(
                    `Payroll for ${farmerName(farmerId)} cannot be recalculated because existing payments exceed the recalculated earnings.`
                );
            }

            // remaining_balance is generated by PostgreSQL.
            // Do not include it in INSERT or UPDATE payloads.
            const payload = {
                farmer_id: farmerId,
                payroll_month: monthStart(month),
                total_workdays: totals.total_workdays,
                total_earnings: earnings,
                total_paid: paid,
                status: paid <= 0
                    ? "unpaid"
                    : paid >= earnings
                        ? "paid"
                        : "partial",
                updated_at: new Date().toISOString()
            };

            if (existing) {
                const { error } = await supabase
                    .from("farmer_monthly_payroll")
                    .update(payload)
                    .eq("id", existing.id);

                if (error) throw error;
            } else {
                const { error } = await supabase
                    .from("farmer_monthly_payroll")
                    .insert(payload);

                if (error) throw error;
            }
        }

        await reloadCurrentData();

        showToast("Monthly payroll generated successfully.");
    } catch (error) {
        console.error("Payroll generation failed:", error);
        showToast(error.message || "Unable to generate payroll.", "error");
    } finally {
        button.disabled = false;
        button.textContent = "Generate Payroll";
    }
}

/* ============================================================
   PAYMENT MODAL
   ============================================================ */

function closePaymentModal() {
    const dialog = $("paymentDialog");

    if (!dialog) return;

    if (dialog.open) {
        dialog.close();
    }
}

function openPaymentDialog(payrollId) {
    if (!hasPermission("farmer_wages.manage")) {
        showToast("You do not have permission to release payments.", "error");
        return;
    }

    const payroll = payrolls.find(
        row => String(row.id) === String(payrollId)
    );

    if (!payroll) {
        showToast("Payroll record could not be found.", "error");
        return;
    }

    const balance = payroll.remaining_balance == null
        ? Number(payroll.total_earnings || 0) - Number(payroll.total_paid || 0)
        : Number(payroll.remaining_balance);

    if (!Number.isFinite(balance) || balance <= 0) {
        showToast("This payroll has no remaining balance.", "error");
        return;
    }

    $("paymentForm").reset();

    $("paymentPayrollId").value = String(payroll.id);
    $("paymentFarmerLabel").textContent =
        `Farmer: ${farmerName(payroll.farmer_id)}`;

    $("paymentBalanceLabel").textContent =
        `Outstanding balance: ${money(balance)}`;

    $("paymentAmount").value = "";
    $("paymentAmount").min = "0.01";
    $("paymentAmount").max = balance.toFixed(2);
    $("paymentDate").value = todayString;
    $("paymentMethod").value = "cash";

    $("paymentDialog").showModal();
}

/* ============================================================
   RECORD SALARY PAYMENT
   ============================================================ */

async function recordPayment(event) {
    event.preventDefault();

    if (!hasPermission("farmer_wages.manage")) {
        showToast("You do not have permission to release payments.", "error");
        return;
    }

    const payrollIdValue = $("paymentPayrollId").value.trim();
    const amountValue = $("paymentAmount").value.trim();
    const paymentDate = $("paymentDate").value;
    const method = $("paymentMethod").value;
    const remarks = $("paymentRemarks").value.trim();

    const payroll = payrolls.find(
        row => String(row.id) === payrollIdValue
    );

    const amount = Number(amountValue);

    const validDate =
        /^\d{4}-\d{2}-\d{2}$/.test(paymentDate) &&
        !Number.isNaN(
            new Date(`${paymentDate}T00:00:00`).getTime()
        );

    const validMethods = [
        "cash",
        "gcash",
        "bank_transfer",
        "other"
    ];

    if (
        !payrollIdValue ||
        !payroll ||
        !amountValue ||
        !Number.isFinite(amount) ||
        amount <= 0 ||
        !validDate ||
        !validMethods.includes(method)
    ) {
        showToast("Enter valid payment details.", "error");
        return;
    }

    const balance = payroll.remaining_balance == null
        ? Number(payroll.total_earnings || 0) - Number(payroll.total_paid || 0)
        : Number(payroll.remaining_balance);

    if (!Number.isFinite(balance) || balance <= 0) {
        showToast("This payroll has no remaining balance.", "error");
        return;
    }

    if (amount > balance + 0.001) {
        showToast(
            `Payment cannot exceed the remaining balance of ${money(balance)}.`,
            "error"
        );
        return;
    }

    const button = $("paymentForm").querySelector('[type="submit"]');

    if (button.disabled) return;

    button.disabled = true;
    button.textContent = "Processing...";

    try {
        const { error } = await supabase.rpc(
            "record_farmer_salary_payment",
            {
                p_payroll_id: payroll.id,
                p_amount: Number(amount.toFixed(2)),
                p_payment_date: `${paymentDate}T12:00:00+08:00`,
                p_received_by: payroll.farmer_id,
                p_payment_method: method,
                p_remarks: remarks || null
            }
        );

        if (error) throw error;

        closePaymentModal();

        await reloadCurrentData();

        showToast("Farmer wage payment recorded successfully.");
    } catch (error) {
        console.error("Recording wage payment failed:", error);
        showToast(error.message || "Unable to record wage payment.", "error");
    } finally {
        button.disabled = false;
        button.textContent = "Confirm Payment";
    }
}

/* ============================================================
   FORM INITIALIZATION
   ============================================================ */

function initializeMonthFilters() {
    $("payrollMonth").value = currentMonth;

    $("workLogMonth").innerHTML = `
        <option value="${currentMonth}">${currentMonth}</option>
    `;

    $("workLogMonth").value = currentMonth;
}

function initializeForms() {
    setSelectOptions($("workFarmer"));
    setSelectOptions($("rateFarmer"));

    $("workDate").value = todayString;
    $("rateEffectiveDate").value = todayString;
    $("paymentDate").value = todayString;

    $("workFarmer").addEventListener("change", updateRatePreview);
    $("workDate").addEventListener("change", updateRatePreview);

    $("rateForm").addEventListener("submit", saveDailyRate);
    $("workLogForm").addEventListener("submit", saveWorkday);
    $("paymentForm").addEventListener("submit", recordPayment);

    $("generatePayrollBtn").addEventListener("click", generatePayroll);

    $("payrollMonth").addEventListener("change", async () => {
        try {
            await loadPayrolls();
            renderSummary();
            renderPayrolls();
        } catch (error) {
            showToast(
                error.message || "Unable to load selected payroll month.",
                "error"
            );
        }
    });

    $("workLogMonth").addEventListener("change", async () => {
        try {
            await loadWorkLogs($("workLogMonth").value);
            renderWorkLogs();
        } catch (error) {
            showToast(
                error.message || "Unable to load workday records.",
                "error"
            );
        }
    });

    $("closePaymentDialog").addEventListener(
        "click",
        closePaymentModal
    );

    $("paymentDialog").addEventListener("click", event => {
        if (event.target === $("paymentDialog")) {
            closePaymentModal();
        }
    });

    $("paymentDialog").addEventListener("close", () => {
        $("paymentForm").reset();
        $("paymentPayrollId").value = "";
    });
}

/* ============================================================
   PAGE INITIALIZATION
   ============================================================ */

async function initializePage() {
    setLoading(true);

    try {
        const context = await initAccountantPage();

        if (!context) return;

        await initializeOnlineIndicator();

        currentUser = context.user;

        if (
            !hasPermission("farmer_wages.view") &&
            !hasPermission("farmer_wages.manage")
        ) {
            $("loadingState").hidden = true;

            showError(
                "You do not have permission to view Farmer Wage Management."
            );

            return;
        }

        initializeMonthFilters();

        await Promise.all([
            loadFarmers(),
            loadRates(),
            loadWorkLogs(),
            loadPayrolls(),
            loadPayments()
        ]);

        initializeForms();
        renderAll();

        setLoading(false);
    } catch (error) {
        console.error(
            "Farmer Wage Management initialization failed:",
            error
        );

        setLoading(false);

        showError(
            error.message || "Unable to initialize Farmer Wage Management."
        );
    }
}

initializePage();
