
/* =====================================================
   SENIORSHELF ADMIN DASHBOARD
   Additive extension — keeps existing Buyer/Seller code.
===================================================== */

var isAdmin = false;

/* CREATE ADMIN NAVIGATION AND PAGE */
function createAdminInterface() {
  const navigation = $("#navigation");

  if (navigation && !$("#adminNavButton")) {
    const button = document.createElement("button");
    button.id = "adminNavButton";
    button.className = "nav-link admin-only hidden";
    button.dataset.page = "admin";
    button.textContent = "Admin";

    button.addEventListener("click", () => {
      activeLevel = "All";
      setPage("admin");
    });

    navigation.appendChild(button);
  }

  if (!$("#adminPage")) {
    const homePage = $("#homePage");

    const page = document.createElement("section");
    page.id = "adminPage";
    page.className = "page hidden";

    page.innerHTML = `
      <div class="admin-dashboard">
        <div class="admin-heading">
          <div>
            <p class="eyebrow">SENIORSHELF CONTROL</p>
            <h1>Admin Dashboard</h1>
            <p>Manage listings and verify buyer payments.</p>
          </div>
          <button class="solid-button" id="adminRefresh" type="button">
            REFRESH ↻
          </button>
        </div>

        <div class="admin-section">
          <div class="admin-section-heading">
            <h2>All Listings</h2>
            <span id="adminListingCount">0 ITEMS</span>
          </div>
          <div id="adminListings">
            <p class="empty-state">Loading listings...</p>
          </div>
        </div>

        <div class="admin-section">
          <div class="admin-section-heading">
            <h2>Payment Verification</h2>
            <span id="adminPaymentCount">0 PAYMENTS</span>
          </div>
          <div id="adminPayments">
            <p class="empty-state">Loading payments...</p>
          </div>
        </div>
      </div>
    `;

    if (homePage) {
      homePage.insertAdjacentElement("afterend", page);
    }
  }

  if (!$("#adminRefresh")?.dataset.listenerAdded) {
    const refresh = $("#adminRefresh");

    if (refresh) {
      refresh.dataset.listenerAdded = "true";
      refresh.addEventListener("click", loadAdminData);
    }
  }
}

/* ADMIN STYLING */
const adminStyle = document.createElement("style");

adminStyle.textContent = `
.admin-dashboard {
  padding: 24px 0 60px;
}

.admin-heading {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 20px;
  margin-bottom: 36px;
  padding-bottom: 24px;
  border-bottom: 1px solid var(--line);
}

.admin-heading h1 {
  margin: 8px 0;
}

.admin-heading p {
  color: var(--muted);
  font-size: 12px;
}

.admin-section {
  margin: 30px 0;
}

.admin-section-heading {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  margin-bottom: 16px;
}

.admin-section-heading h2 {
  font-size: 20px;
}

.admin-section-heading span {
  font: 10px 'DM Mono', monospace;
  color: var(--muted);
}

.admin-card {
  border: 1px solid var(--line);
  background: #fffdf7;
  padding: 16px;
  margin-bottom: 12px;
}

.admin-card .list-thumb {
  flex-shrink: 0;
}

.admin-card img {
  max-width: 100%;
}

.admin-card-details {
  min-width: 0;
  flex: 1;
}

.admin-card-details strong {
  display: block;
  margin-bottom: 5px;
}

.admin-card-details p {
  font-size: 11px;
  color: var(--muted);
  margin: 4px 0;
  overflow-wrap: anywhere;
}

.admin-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 14px;
}

.admin-proof-image {
  display: block;
  width: 100%;
  max-width: 360px;
  max-height: 420px;
  object-fit: contain;
  object-position: left center;
  margin: 14px 0;
  border: 1px solid var(--line);
  background: white;
}

.admin-status {
  display: inline-block;
  padding: 5px 8px;
  border: 1px solid var(--line);
  font: 10px 'DM Mono', monospace;
  margin-top: 6px;
}

.admin-approve {
  background: var(--blue);
  color: white;
  border: 1px solid var(--blue);
  padding: 10px 14px;
  cursor: pointer;
  font: 10px 'DM Mono', monospace;
}

.admin-reject {
  background: transparent;
  border: 1px solid var(--line);
  padding: 10px 14px;
  cursor: pointer;
  font: 10px 'DM Mono', monospace;
}

.admin-actions button:disabled {
  opacity: .5;
  cursor: wait;
}

@media(max-width:600px) {
  .admin-heading {
    align-items: flex-start;
    flex-direction: column;
  }

  .admin-card {
    padding: 12px;
  }
}
`;

document.head.appendChild(adminStyle);

/* CHECK ADMIN STATUS WHEN LOADING PROFILE */
async function loadProfileData() {
  const sb = getClient();

  const { data, error } = await sb.from("profiles")
    .select("id, display_name, active_role, school_level, grade, semester")
    .eq("id", currentUser.id)
    .single();

  if (error) throw error;

  profile = data;
  activeRole = data.active_role || "buyer";

  const { data: adminResult, error: adminError } =
    await sb.rpc("is_admin");

  isAdmin = !adminError && adminResult === true;

  createAdminInterface();
  renderAccount();
}

/* UPDATE ACCOUNT UI */
function renderAccount() {
  const logged = !!currentUser;

  document.body.classList.toggle("logged-out", !logged);

  $("#navigation").classList.toggle("hidden", !logged);
  $("#accountLinks").classList.toggle("hidden", logged);
  $("#userTools").classList.toggle("hidden", !logged);

  $("#switchRole").textContent = activeRole.toUpperCase() + " ↻";

  $$(".seller-only").forEach(button => {
    button.classList.toggle("hidden", activeRole !== "seller");
  });

  $$(".admin-only").forEach(button => {
    button.classList.toggle("hidden", !logged || !isAdmin);
  });

  $("#cartCount").textContent = cart.length;
  $("#inboxCount").textContent = chats.length;
}

/* PAGE NAVIGATION WITH ADMIN ACCESS CHECK */
function setPage(name) {
  if (!currentUser && name !== "landing") {
    openAuth("login");
    return;
  }

  if (name === "admin" && !isAdmin) {
    notify("You do not have admin access.");
    return;
  }

  if (name === "sell" && activeRole !== "seller") {
    notify("Switch to Seller mode to list items.");
    return;
  }

  if (name === "inbox") activeChat = null;

  currentPage = name;

  $$(".page").forEach(page => page.classList.add("hidden"));

  const target = $("#" + name + "Page");

  if (target) target.classList.remove("hidden");

  $$(".nav-link").forEach(button => {
    button.classList.toggle("active", button.dataset.page === name);
  });

  if (name === "home") loadProducts();
  if (name === "cart") loadCart();
  if (name === "orders") loadOrders();
  if (name === "inbox") loadInbox();
  if (name === "level") loadProfile();
  if (name === "sell") loadSellerData();
  if (name === "admin") loadAdminData();

  window.scrollTo({ top: 0, behavior: "smooth" });
}

/* LOAD ALL ADMIN DATA */
async function loadAdminData() {
  if (!currentUser || !isAdmin) return;

  createAdminInterface();

  const listingsBox = $("#adminListings");
  const paymentsBox = $("#adminPayments");

  listingsBox.innerHTML =
    '<p class="empty-state">Loading listings...</p>';

  paymentsBox.innerHTML =
    '<p class="empty-state">Loading payment submissions...</p>';

  try {
    await Promise.all([
      loadAdminListings(),
      loadAdminPayments()
    ]);
  } catch (error) {
    showError(error, "Could not load admin dashboard.");
  }
}

/* LOAD ALL PRODUCTS, INCLUDING UNAVAILABLE AND SOLD */
async function loadAdminListings() {
  const box = $("#adminListings");

  const { data, error } = await getClient()
    .from("products")
    .select(`
      id,
      name,
      category,
      school_level,
      grade,
      condition,
      price,
      description,
      status,
      image_path,
      created_at,
      seller_id,
      profiles:profiles!products_seller_id_fkey(display_name)
    `)
    .order("created_at", { ascending: false });

  if (error) throw error;

  const listings = data || [];

  $("#adminListingCount").textContent =
    `${listings.length} ITEMS`;

  if (!listings.length) {
    box.innerHTML =
      '<div class="empty-panel">No listings found.</div>';
    return;
  }

  box.innerHTML = listings.map(product => {
    const image = product.image_path
      ? getClient().storage
          .from("product-images")
          .getPublicUrl(product.image_path).data.publicUrl
      : "";

    return `
      <div class="admin-card">
        <div class="list-row">
          <div class="list-thumb">
            ${image
              ? `<img src="${escapeHTML(image)}" alt="">`
              : escapeHTML(product.category || "Item")}
          </div>

          <div class="admin-card-details">
            <strong>${escapeHTML(product.name)}</strong>

            <p>
              ${escapeHTML(product.category || "")}
              · ${escapeHTML(product.school_level || "")}
              · ${escapeHTML(product.condition || "")}
            </p>

            <p>
              Seller:
              ${escapeHTML(product.profiles?.display_name || "Seller")}
            </p>

            <strong>${money(product.price)}</strong>

            <span class="admin-status">
              ${escapeHTML((product.status || "").toUpperCase())}
            </span>
          </div>
        </div>
      </div>
    `;
  }).join("");
}

/* LOAD PAYMENT PROOFS AND PRIVATE IMAGES */
async function loadAdminPayments() {
  const box = $("#adminPayments");
  const sb = getClient();

  const { data: proofs, error: proofError } = await sb
    .from("payment_proofs")
    .select("id, order_id, image_path, status, uploaded_at")
    .order("uploaded_at", { ascending: false });

  if (proofError) throw proofError;

  if (!proofs?.length) {
    $("#adminPaymentCount").textContent = "0 PAYMENTS";
    box.innerHTML =
      '<div class="empty-panel">No payment proofs submitted yet.</div>';
    return;
  }

  const orderIds = [...new Set(proofs.map(p => p.order_id))];

  const { data: orders, error: orderError } = await sb
    .from("orders")
    .select("id,buyer_id,seller_id,total_price,status,created_at")
    .in("id", orderIds);

  if (orderError) throw orderError;

  const userIds = [
    ...new Set((orders || []).flatMap(order => [
      order.buyer_id,
      order.seller_id
    ]))
  ];

  const { data: profiles, error: profileError } = await sb
    .from("profiles")
    .select("id,display_name")
    .in("id", userIds);

  if (profileError) throw profileError;

  const { data: items, error: itemError } = await sb
    .from("order_items")
    .select("order_id,product_name,price")
    .in("order_id", orderIds);

  if (itemError) throw itemError;

  const orderMap = new Map(
    (orders || []).map(order => [order.id, order])
  );

  const profileMap = new Map(
    (profiles || []).map(person => [person.id, person.display_name])
  );

  const itemMap = new Map(
    (items || []).map(item => [item.order_id, item])
  );

  $("#adminPaymentCount").textContent =
    `${proofs.length} PAYMENTS`;

  const paymentCards = await Promise.all(proofs.map(async proof => {
    const order = orderMap.get(proof.order_id);
    const item = itemMap.get(proof.order_id);

    if (!order) return "";

    const buyerName =
      profileMap.get(order.buyer_id) || "Buyer";

    const sellerName =
      profileMap.get(order.seller_id) || "Seller";

    let imageUrl = "";

    if (proof.image_path) {
      const { data: signedImage, error: imageError } =
        await sb.storage
          .from("payment-proofs")
          .createSignedUrl(proof.image_path, 600);

      if (!imageError) {
        imageUrl = signedImage?.signedUrl || "";
      }
    }

    const canReview =
      proof.status === "pending" &&
      ["waiting_payment", "payment_review"].includes(order.status);

    return `
      <div class="admin-card">
        <div class="admin-card-details">
          <strong>
            ${escapeHTML(item?.product_name || "Order item")}
          </strong>

          <p>Buyer: ${escapeHTML(buyerName)}</p>
          <p>Seller: ${escapeHTML(sellerName)}</p>
          <p>Order ID: ${escapeHTML(order.id)}</p>

          <strong>${money(order.total_price)}</strong>

          <p>
            Order status:
            ${escapeHTML(order.status.toUpperCase())}
          </p>

          <p>
            Proof status:
            ${escapeHTML(proof.status.toUpperCase())}
          </p>

          <p>
            Submitted:
            ${new Date(proof.uploaded_at).toLocaleString("id-ID")}
          </p>
        </div>

        ${imageUrl
          ? `<a href="${escapeHTML(imageUrl)}" target="_blank" rel="noopener">
               <img
                 class="admin-proof-image"
                 src="${escapeHTML(imageUrl)}"
                 alt="Payment proof"
               >
             </a>`
          : '<p class="product-meta">Payment image could not be opened.</p>'
        }

        ${canReview ? `
          <div class="admin-actions">
            <button
              class="admin-approve"
              type="button"
              data-admin-verify="${escapeHTML(order.id)}"
              data-approve="true"
            >
              APPROVE PAYMENT
            </button>

            <button
              class="admin-reject"
              type="button"
              data-admin-verify="${escapeHTML(order.id)}"
              data-approve="false"
            >
              REJECT PAYMENT
            </button>
          </div>
        ` : ""}
      </div>
    `;
  }));

  box.innerHTML = paymentCards.join("") ||
    '<div class="empty-panel">No payment records found.</div>';
}

/* APPROVE OR REJECT PAYMENT */
$("#adminPayments")?.addEventListener("click", async event => {
  const button = event.target.closest("[data-admin-verify]");

  if (!button) return;

  if (!isAdmin) {
    notify("You do not have admin access.");
    return;
  }

  const orderId = button.dataset.adminVerify;
  const approve = button.dataset.approve === "true";

  const confirmation = approve
    ? "Approve this payment? The item will be marked as sold and buyer-seller chat will be created."
    : "Reject this payment? The order will be cancelled.";

  if (!confirm(confirmation)) return;

  const buttons = $$("#adminPayments [data-admin-verify]");

  buttons.forEach(item => item.disabled = true);

  try {
    const { error } = await getClient().rpc("verify_payment", {
      p_order_id: orderId,
      p_approve: approve
    });

    if (error) throw error;

    notify(
      approve
        ? "Payment approved. Order marked as paid."
        : "Payment rejected. Order cancelled."
    );

    await loadAdminData();
    await loadProducts();
    await loadOrders();
    await loadInbox();

  } catch (error) {
    showError(error, "Could not verify this payment.");
    buttons.forEach(item => item.disabled = false);
  }
});

/* RESET ADMIN ACCESS ON LOGOUT */
const originalLogoutAdminExtension = $("#logout");

originalLogoutAdminExtension.addEventListener("click", () => {
  isAdmin = false;
});

/* INITIALIZE THE ADMIN INTERFACE */
createAdminInterface();
renderAccount();
