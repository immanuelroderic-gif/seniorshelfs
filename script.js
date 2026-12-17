/* SeniorShelf — Supabase-backed application
   Configure SUPABASE_URL and SUPABASE_ANON_KEY in config.js before running. */

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];

const LEVELS = ["SD", "SMP", "SMA", "SMK", "University"];
const CATEGORIES = ["Uniforms", "Books", "Stationery", "Bags", "Other"];

let supabaseClient = null;
let currentUser = null;
let profile = null;
let activeRole = "buyer";
let currentPage = "landing";
let authMode = "login";
let products = [];
let cart = [];
let chats = [];
let selectedPhoto = null;
let currentDetailId = null;
let activeLevel = "All";
let activeChat = null;
let messageChannel = null;
let toastTimer;
var isAdmin = false;

const ADMIN_USER_IDS = new Set([
  "a23d6df2-5af9-41ac-bafe-27a044b1133f"
]);

function escapeHTML(value = "") {
  return String(value).replace(/[&<>"']/g, c => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[c]);
}

function money(n) {
  return "Rp" + Number(n || 0).toLocaleString("id-ID");
}

function notify(message) {
  const t = $("#toast");
  if (!t) return;

  t.textContent = message;
  t.classList.add("show");
  clearTimeout(toastTimer);

  toastTimer = setTimeout(() => t.classList.remove("show"), 3000);
}

function getClient() {
  if (!window.supabase?.createClient) {
    throw new Error("Supabase library did not load. Check your internet connection.");
  }

  if (
    !window.SENIORSHELF_CONFIG?.SUPABASE_URL ||
    !window.SENIORSHELF_CONFIG?.SUPABASE_ANON_KEY ||
    window.SENIORSHELF_CONFIG.SUPABASE_URL.includes("YOUR_")
  ) {
    throw new Error("Add your Supabase project URL and anon key to config.js first.");
  }

  if (!supabaseClient) {
    supabaseClient = window.supabase.createClient(
      window.SENIORSHELF_CONFIG.SUPABASE_URL,
      window.SENIORSHELF_CONFIG.SUPABASE_ANON_KEY
    );
  }

  return supabaseClient;
}

function showError(error, fallback = "Something went wrong. Please try again.") {
  console.error(error);

  const message = error?.message || fallback;

  if (/Invalid login credentials/i.test(message)) {
    notify("Email or password is incorrect.");
  } else if (/Email not confirmed/i.test(message)) {
    notify("Check your email to confirm your account, then log in.");
  } else if (/config.js|Supabase library/i.test(message)) {
    notify(message);
  } else {
    notify(message.length > 150 ? fallback : message);
  }
}

function setBusy(button, busy, label) {
  if (!button) return;

  if (busy) {
    button.dataset.originalText = button.textContent;
    button.disabled = true;
    button.textContent = label || "PLEASE WAIT…";
  } else {
    button.disabled = false;
    button.textContent = button.dataset.originalText || button.textContent;
    delete button.dataset.originalText;
  }
}

/* =====================================================
   ACCOUNT AND PROFILE
===================================================== */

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

function openAuth(mode) {
  authMode = mode;

  const signup = mode === "signup";

  $("#authTitle").innerHTML = signup
    ? "Join the <em>shelf.</em>"
    : "Come on <em>in.</em>";

  $("#authIntro").textContent = signup
    ? "Make an account and find your community."
    : "Your next good find is waiting.";

  $("#nameWrap").classList.toggle("hidden", !signup);
  $("#roleWrap").classList.toggle("hidden", !signup);
  $("#authName").required = signup;
  $("#authPassword").minLength = 8;
  $("#authPassword").placeholder = "At least 8 characters";

  $("#authSubmit").textContent = signup
    ? "CREATE ACCOUNT ↗"
    : "LOGIN ↗";

  $("#authSwitch").innerHTML = signup
    ? 'Already have an account? <button type="button" id="switchToLogin">Login ↗</button>'
    : 'New here? <button type="button" id="switchToSignup">Make an account ↗</button>';

  $("#authModal").classList.remove("hidden");

  setTimeout(() => $("#authUsername").focus(), 50);
}

function closeAuth() {
  $("#authModal").classList.add("hidden");
  $("#authForm").reset();
}

/* =====================================================
   PAGE NAVIGATION
===================================================== */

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

  if (name === "inbox") {
    if (messageChannel) {
      getClient().removeChannel(messageChannel);
      messageChannel = null;
    }

    activeChat = null;
  }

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

/* =====================================================
   PRODUCTS
===================================================== */

function mapProduct(row) {
  return {
    id: row.id,
    name: row.name,
    category: row.category,
    level: row.school_level,
    grade: row.grade || "",
    condition: row.condition,
    price: Number(row.price),
    desc: row.description || "",
    sellerId: row.seller_id,
    seller: row.profiles?.display_name || "SeniorShelf seller",
    image: row.image_path
      ? getClient().storage.from("product-images").getPublicUrl(row.image_path).data.publicUrl
      : "",
    status: row.status,
    createdAt: row.created_at
  };
}

async function loadProducts() {
  const grid = $("#productGrid");
  if (!grid) return;

  grid.innerHTML = '<p class="empty-state">Loading real listings…</p>';

  try {
    const { data, error } = await getClient().from("products")
      .select("*, profiles:profiles!products_seller_id_fkey(display_name)")
      .eq("status", "active")
      .order("created_at", { ascending: false });

    if (error) throw error;

    products = (data || []).map(mapProduct);
    renderProducts();
  } catch (error) {
    grid.innerHTML = "";
    showError(error, "Could not load listings.");
  }
}

function renderProducts() {
  const query = ($("#searchInput").value || "").toLowerCase().trim();
  const category = $("#categoryFilter").value;
  const level = $("#levelFilter").value;

  const filtered = products.filter(p =>
    [p.name, p.category, p.level, p.seller, p.desc]
      .join(" ").toLowerCase().includes(query) &&
    (category === "All" || p.category === category) &&
    (level === "All" || p.level === level) &&
    (activeLevel === "All" || p.level === activeLevel)
  );

  $("#resultCount").textContent = `${filtered.length} ITEMS`;
  $("#emptyProducts").classList.toggle("hidden", filtered.length > 0);

  $("#productGrid").innerHTML = filtered.map(p => `
    <article class="product-card">
      <div class="product-photo" data-detail="${p.id}" role="button" tabindex="0">
        ${p.image
          ? `<img src="${escapeHTML(p.image)}" alt="${escapeHTML(p.name)}">`
          : `<div class="product-art">${escapeHTML(p.category)}</div>`
        }
        <span class="product-tag">${escapeHTML(p.condition)}</span>
        <button class="save-item" data-add="${p.id}" aria-label="Add to cart">＋</button>
      </div>

      <div class="product-info">
        <div class="product-category">${escapeHTML(p.category)} / ${escapeHTML(p.level)}</div>
        <h3 class="product-name" data-detail="${p.id}">${escapeHTML(p.name)}</h3>
        <div class="product-meta">Listed by ${escapeHTML(p.seller)}</div>

        <div class="product-bottom">
          <span class="product-price">${money(p.price)}</span>
          <button class="mini-add" data-add="${p.id}">ADD +</button>
        </div>
      </div>
    </article>
  `).join("");
}

async function addToCart(id) {
  try {
    const sb = getClient();
    const p = products.find(x => x.id === id);

    if (!p) return;

    if (p.sellerId === currentUser.id) {
      notify("You cannot add your own listing to your cart.");
      return;
    }

    const { error } = await sb.from("cart_items")
      .insert({ user_id: currentUser.id, product_id: p.id });

    if (error && error.code !== "23505") throw error;

    await loadCart(false);
    renderAccount();

    notify(error
      ? "This item is already in your cart."
      : "Added to your cart!"
    );
  } catch (error) {
    showError(error, "Could not add this item to cart.");
  }
}

/* =====================================================
   CART AND CHECKOUT
===================================================== */

async function loadCart(render = true) {
  try {
    const { data, error } = await getClient().from("cart_items")
      .select("product_id, products:products!cart_items_product_id_fkey(*, profiles:profiles!products_seller_id_fkey(display_name))")
      .eq("user_id", currentUser.id)
      .order("created_at", { ascending: false });

    if (error) throw error;

    cart = (data || [])
      .filter(x => x.products?.status === "active")
      .map(x => mapProduct(x.products));

    renderAccount();

    if (render) renderCart();
  } catch (error) {
    showError(error, "Could not load your cart.");
  }
}

function renderCart() {
  if (!cart.length) {
    $("#cartItems").innerHTML =
      '<div class="empty-panel">Your cart is empty.<br>Go find something good on the shelf.</div>';

    $("#cartSummary").innerHTML = "";
    return;
  }

  $("#cartItems").innerHTML = cart.map(p => `
    <div class="list-row">
      <div class="list-thumb">
        ${p.image
          ? `<img src="${escapeHTML(p.image)}" alt="">`
          : escapeHTML(p.category)
        }
      </div>

      <div class="list-details">
        <strong>${escapeHTML(p.name)}</strong>
        <p>${escapeHTML(p.level)} · ${escapeHTML(p.condition)}</p>
        <strong>${money(p.price)}</strong>
      </div>

      <button class="row-action" data-remove="${p.id}">REMOVE</button>
    </div>
  `).join("");

  const total = cart.reduce((sum, p) => sum + p.price, 0);

  $("#cartSummary").innerHTML = `
    <strong>Order total: ${money(total)}</strong>
    <p class="product-meta">You will complete payment after placing your order.</p>
    <button class="solid-button" id="checkout">PLACE ORDER ↗</button>
  `;
}

async function removeFromCart(id) {
  try {
    const { error } = await getClient().from("cart_items")
      .delete()
      .eq("user_id", currentUser.id)
      .eq("product_id", id);

    if (error) throw error;

    await loadCart();
  } catch (error) {
    showError(error, "Could not remove this item.");
  }
}

async function checkout() {
  if (!cart.length) return;

  const button = $("#checkout");
  setBusy(button, true, "PLACING ORDER…");

  try {
    const { error } = await getClient().rpc("checkout_cart", {
      product_ids: cart.map(p => p.id)
    });

    if (error) throw error;

    await loadCart(false);
    renderAccount();

    notify("Order created. Please complete QRIS payment and submit your proof.");
    setPage("orders");
  } catch (error) {
    showError(error, "Could not place your order. Refresh your cart and try again.");
  } finally {
    setBusy(button, false);
  }
}

/* =====================================================
   ORDERS AND PAYMENT
===================================================== */

async function loadOrders() {
  const box = $("#ordersContent");
  if (!box) return;

  box.innerHTML = '<p class="empty-state">Loading your orders…</p>';

  try {
    const { data, error } = await getClient()
      .from("orders")
      .select(`
        id,
        total_price,
        status,
        created_at,
        order_items:order_items!order_items_order_id_fkey(product_name, price),
        seller:profiles!orders_seller_id_fkey(display_name),
        payment_proofs:payment_proofs!payment_proofs_order_id_fkey(status)
      `)
      .eq("buyer_id", currentUser.id)
      .order("created_at", { ascending: false });

    if (error) throw error;

    renderOrders(data || []);
  } catch (error) {
    box.innerHTML = "";
    showError(error, "Could not load your orders.");
  }
}

function renderOrders(orders) {
  const box = $("#ordersContent");
  if (!box) return;

  if (!orders.length) {
    box.innerHTML = `
      <div class="empty-panel">
        You have no orders yet.<br>
        Find something good on the shelf!
      </div>
    `;
    return;
  }

  box.innerHTML = orders.map(order => {
    const item = order.order_items;
    const status = order.status;

    let paymentSection = "";

    if (status === "waiting_payment") {
      paymentSection = `
        <div class="payment-section">
          <h3>Complete your payment</h3>
          <p>Scan this QRIS to pay for your order.</p>

          <div class="qris-wrapper">
            <img src="assets/qris.jpeg" alt="SeniorShelf QRIS Payment" class="qris-image">
          </div>

          <p class="product-meta">
            After payment, upload your payment receipt below.
          </p>

          <form class="payment-proof-form" data-order="${order.id}">
            <label>
              PAYMENT RECEIPT
              <input type="file" accept="image/*" data-proof-file required>
            </label>

            <button class="solid-button" type="submit">
              SUBMIT PAYMENT PROOF ↗
            </button>
          </form>

          <button class="row-action" type="button" data-cancel-order="${order.id}">
            CANCEL ORDER
          </button>
        </div>
      `;
    } else if (status === "payment_review") {
      paymentSection = `
        <div class="payment-notice">
          <strong>Payment under review</strong>
          <p>Your payment receipt has been submitted. Please wait for admin verification.</p>
        </div>
      `;
    } else if (status === "paid") {
      paymentSection = `
        <div class="payment-notice">
          <strong>Payment approved!</strong>
          <p>Your payment has been verified. You can now contact the seller through your inbox.</p>
        </div>
      `;
    } else if (status === "completed") {
      paymentSection = `
        <div class="payment-notice">
          <strong>Order completed</strong>
          <p>This order has been completed.</p>
        </div>
      `;
    } else if (status === "cancelled") {
      paymentSection = `
        <div class="payment-notice">
          <strong>Order cancelled</strong>
          <p>This order is no longer active.</p>
        </div>
      `;
    }

    return `
      <div class="order-card">
        <div class="list-row">
          <div class="list-details">
            <strong>${escapeHTML(item?.product_name || "Order item")}</strong>
            <p>Seller: ${escapeHTML(order.seller?.display_name || "Seller")}</p>
            <strong>${money(order.total_price)}</strong>
            <p>Status: ${escapeHTML(status.replaceAll("_", " ").toUpperCase())}</p>
            <p class="product-meta">
              Order date: ${new Date(order.created_at).toLocaleDateString("id-ID")}
            </p>
          </div>
        </div>

        ${paymentSection}
      </div>
    `;
  }).join("");
}

async function uploadPaymentProof(event) {
  event.preventDefault();

  const form = event.target;
  const orderId = form.dataset.order;
  const file = form.querySelector("[data-proof-file]")?.files?.[0];
  const button = form.querySelector('button[type="submit"]');

  if (!file) {
    notify("Please select your payment receipt.");
    return;
  }

  if (!file.type.startsWith("image/")) {
    notify("Please upload an image.");
    return;
  }

  if (file.size > 5 * 1024 * 1024) {
    notify("Choose an image under 5 MB.");
    return;
  }

  setBusy(button, true, "UPLOADING…");

  let imagePath = null;

  try {
    const sb = getClient();

    const ext = (file.name.split(".").pop() || "jpg")
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "") || "jpg";

    imagePath = `${orderId}/${currentUser.id}/${Date.now()}.${ext}`;

    const { error: uploadError } = await sb.storage
      .from("payment-proofs")
      .upload(imagePath, file, {
        cacheControl: "3600",
        upsert: false,
        contentType: file.type
      });

    if (uploadError) throw uploadError;

    const { error } = await sb.rpc("submit_payment_proof", {
      p_order_id: orderId,
      p_image_path: imagePath
    });

    if (error) {
      await sb.storage.from("payment-proofs").remove([imagePath]);
      throw error;
    }

    notify("Payment proof submitted successfully!");
    await loadOrders();
  } catch (error) {
    showError(error, "Could not upload payment proof.");
  } finally {
    setBusy(button, false);
  }
}

async function cancelOrder(orderId) {
  if (!confirm("Are you sure you want to cancel this order?")) return;

  try {
    const { error } = await getClient().rpc("cancel_order", {
      p_order_id: orderId
    });

    if (error) throw error;

    notify("Order cancelled.");
    await loadOrders();
    await loadProducts();
  } catch (error) {
    showError(error, "Could not cancel this order.");
  }
}

/* =====================================================
   INBOX AND CHAT
===================================================== */

async function loadInbox() {
  try {
    const { data, error } = await getClient().from("conversations")
      .select(`
        id,
        created_at,
        buyer_id,
        seller_id,
        product_id,
        order_items:order_items!conversations_order_item_id_fkey(product_name, price),
        buyer:profiles!conversations_buyer_id_fkey(display_name),
        seller:profiles!conversations_seller_id_fkey(display_name),
        products:products!conversations_product_id_fkey(name)
      `)
      .order("created_at", { ascending: false });

    if (error) throw error;

    chats = (data || []).map(c => ({
      ...c,
      product: c.order_items?.product_name || c.products?.name || "Order item",
      sellerName: c.seller?.display_name || "Seller",
      buyerName: c.buyer?.display_name || "Buyer",
      otherName: c.buyer_id === currentUser.id
        ? (c.seller?.display_name || "Seller")
        : (c.buyer?.display_name || "Buyer")
    }));

    renderAccount();

    if (currentPage === "inbox") renderInbox();
  } catch (error) {
    showError(error, "Could not load your inbox.");
  }
}

function renderInbox() {
  if (activeChat) {
    renderChat(activeChat);
    return;
  }

  if (!chats.length) {
    $("#inboxContent").innerHTML =
      '<div class="empty-panel">Your inbox is quiet for now.<br>Your seller conversations will appear here after payment approval.</div>';
    return;
  }

  $("#inboxContent").innerHTML = chats.map(c => `
    <div class="list-row">
      <div class="list-thumb">✳</div>
      <div class="list-details">
        <strong>${escapeHTML(c.product)}</strong>
        <p>Chat with: ${escapeHTML(c.otherName)} · Order placed</p>
      </div>
      <button class="row-action" data-chat="${c.id}">OPEN CHAT</button>
    </div>
  `).join("");
}

async function openChat(id) {
  const chat = chats.find(c => c.id === id);
  if (!chat) return;

  if (messageChannel) {
    try {
      await getClient().removeChannel(messageChannel);
    } catch (error) {
      console.warn("Could not remove previous chat channel:", error);
    }

    messageChannel = null;
  }

  activeChat = chat;

  const conversationId = chat.id;

  messageChannel = getClient()
    .channel("messages-" + conversationId)
    .on("postgres_changes", {
      event: "*",
      schema: "public",
      table: "messages",
      filter: `conversation_id=eq.${conversationId}`
    }, payload => {
      if (
        currentPage === "inbox" &&
        activeChat?.id === conversationId
      ) {
        loadMessages(conversationId);
      }
    })
    .subscribe(status => {
      console.log("Chat realtime status:", status);

      if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
        console.error("Chat realtime connection failed.");
      }
    });

  await renderChat(chat);
}

async function renderChat(chat) {
  $("#inboxContent").innerHTML = `
    <div class="chat-panel">
      <button class="back-button" id="backToInbox">← ALL CONVERSATIONS</button>

      <div class="chat-heading">
        <strong>${escapeHTML(chat.product)}</strong>
        <p>Conversation with ${escapeHTML(chat.otherName)}</p>
      </div>

      <div id="messageList" class="message-list">Loading messages…</div>

      <form id="messageForm" class="message-form">
        <input
          id="messageInput"
          maxlength="2000"
          required
          placeholder="Write a message…"
          aria-label="Message"
        >
        <button class="solid-button" type="submit">SEND ↗</button>
      </form>
    </div>
  `;

  await loadMessages(chat.id);
}

async function loadMessages(conversationId) {
  try {
    const { data, error } = await getClient().from("messages")
      .select("id, sender_id, body, created_at")
      .eq("conversation_id", conversationId)
      .order("created_at", { ascending: true });

    if (error) throw error;

    const box = $("#messageList");

    if (!box || !activeChat || activeChat.id !== conversationId) return;

    box.innerHTML = (data || []).length
      ? data.map(m => {
          const senderIsAdmin = ADMIN_USER_IDS.has(m.sender_id);
          const isMine = m.sender_id === currentUser.id;

          let senderName = "User";

          if (senderIsAdmin) {
            senderName = "Admin";
          } else if (isMine) {
            senderName = "You";
          } else if (m.sender_id === activeChat.buyer_id) {
            senderName = activeChat.buyerName;
          } else if (m.sender_id === activeChat.seller_id) {
            senderName = activeChat.sellerName;
          }

          return `
            <div class="message-bubble ${isMine ? "mine" : "theirs"}">
              <p>${escapeHTML(m.body)}</p>
              <small>
                ${escapeHTML(senderName)}
                · ${new Date(m.created_at).toLocaleString()}
              </small>
            </div>
          `;
        }).join("")
      : '<p class="empty-panel">Say hello to start the conversation.</p>';

    box.scrollTop = box.scrollHeight;
  } catch (error) {
    showError(error, "Could not load messages.");
  }
}

async function sendMessage(event) {
  event.preventDefault();

  const input = $("#messageInput");
  const body = input.value.trim();

  if (!body || !activeChat) return;

  const button = event.submitter;
  const conversationId = activeChat.id;

  setBusy(button, true, "SENDING…");

  try {
    const { error } = await getClient().from("messages")
      .insert({
        conversation_id: conversationId,
        sender_id: currentUser.id,
        body
      });

    if (error) throw error;

    input.value = "";
    await loadMessages(conversationId);
  } catch (error) {
    showError(error, "Message could not be sent.");
  } finally {
    setBusy(button, false);
  }
}

/* =====================================================
   SELLER
===================================================== */

async function loadSellerData() {
  if (!currentUser || activeRole !== "seller") return;

  await Promise.all([
    loadMyListings(),
    loadSellerOffers()
  ]);
}

async function loadMyListings() {
  const box = $("#myListings");
  if (!box) return;

  try {
    const { data, error } = await getClient().from("products")
      .select("id,name,category,school_level,condition,price,description,status,image_path,created_at")
      .eq("seller_id", currentUser.id)
      .order("created_at", { ascending: false });

    if (error) throw error;

    if (!data?.length) {
      box.innerHTML = '<div class="empty-panel">You have not listed any items yet.</div>';
      return;
    }

    box.innerHTML = data.map(p => {
      const image = p.image_path
        ? getClient().storage.from("product-images").getPublicUrl(p.image_path).data.publicUrl
        : "";

      const canToggle = ["active", "unavailable"].includes(p.status);

      const actions = canToggle
        ? `
          <button class="row-action"
            data-edit-product="${p.id}"
            data-name="${escapeHTML(p.name)}"
            data-price="${p.price}"
            data-description="${escapeHTML(p.description || "")}">
            EDIT
          </button>

          <button class="row-action"
            data-toggle-product="${p.id}"
            data-status="${p.status === "active" ? "unavailable" : "active"}">
            ${p.status === "active" ? "PAUSE LISTING" : "RELIST"}
          </button>

          <button class="row-action"
            data-delete-product="${p.id}"
            data-image="${escapeHTML(p.image_path || "")}">
            DELETE
          </button>
        `
        : `<span class="product-meta">${escapeHTML(p.status.toUpperCase())}</span>`;

      return `
        <div class="list-row">
          <div class="list-thumb">
            ${image ? `<img src="${escapeHTML(image)}" alt="">` : escapeHTML(p.category)}
          </div>

          <div class="list-details">
            <strong>${escapeHTML(p.name)}</strong>
            <p>${escapeHTML(p.school_level)} · ${escapeHTML(p.condition)} · ${escapeHTML(p.status)}</p>
            <strong>${money(p.price)}</strong>
          </div>

          <div class="seller-row-actions">${actions}</div>
        </div>
      `;
    }).join("");
  } catch (error) {
    showError(error, "Could not load your listings.");
  }
}

async function loadSellerOffers() {
  const box = $("#sellerOffers");
  if (!box) return;

  try {
    const { data, error } = await getClient().from("offers")
      .select("id,amount,status,created_at, products:products!offers_product_id_fkey(name,price), buyer:profiles!offers_buyer_id_fkey(display_name)")
      .eq("seller_id", currentUser.id)
      .order("created_at", { ascending: false });

    if (error) throw error;

    if (!data?.length) {
      box.innerHTML = '<div class="empty-panel">No offers yet. Buyer offers will appear here.</div>';
      return;
    }

    box.innerHTML = data.map(o => `
      <div class="list-row">
        <div class="list-details">
          <strong>${escapeHTML(o.products?.name || "Listing")}</strong>
          <p>From ${escapeHTML(o.buyer?.display_name || "Buyer")} · Listed at ${money(o.products?.price)}</p>
          <strong>${money(o.amount)}</strong>
          <p>Status: ${escapeHTML(o.status.toUpperCase())}</p>
        </div>

        ${o.status === "pending" ? `
          <div class="seller-row-actions">
            <button class="row-action" data-offer-status="accepted" data-offer="${o.id}">ACCEPT</button>
            <button class="row-action" data-offer-status="rejected" data-offer="${o.id}">DECLINE</button>
          </div>
        ` : ""}
      </div>
    `).join("");
  } catch (error) {
    showError(error, "Could not load offers.");
  }
}

async function respondToOffer(id, status) {
  try {
    const { error } = await getClient().rpc("respond_to_offer", {
      p_offer_id: id,
      p_status: status
    });

    if (error) throw error;

    await loadSellerOffers();

    notify(status === "accepted"
      ? "Offer accepted."
      : "Offer declined."
    );
  } catch (error) {
    showError(error, "Could not update offer status.");
  }
}

async function editListing(button) {
  const id = button.dataset.editProduct;

  const name = prompt("Item name:", button.dataset.name || "");
  if (name === null) return;

  if (!name.trim() || name.trim().length > 80) {
    notify("Name must be between 1 and 80 characters.");
    return;
  }

  const priceText = prompt("Price in rupiah:", button.dataset.price || "");
  if (priceText === null) return;

  const price = Number(priceText);

  if (!Number.isFinite(price) || price < 1000) {
    notify("Enter a valid price of at least Rp1,000.");
    return;
  }

  const description = prompt("Description:", button.dataset.description || "");
  if (description === null) return;

  try {
    const { error } = await getClient().from("products")
      .update({
        name: name.trim(),
        price,
        description: description.trim(),
        updated_at: new Date().toISOString()
      })
      .eq("id", id)
      .eq("seller_id", currentUser.id);

    if (error) throw error;

    await loadMyListings();
    await loadProducts();

    notify("Listing updated.");
  } catch (error) {
    showError(error, "Could not edit listing.");
  }
}

async function toggleListing(id, status) {
  try {
    const { error } = await getClient().from("products")
      .update({
        status,
        updated_at: new Date().toISOString()
      })
      .eq("id", id)
      .eq("seller_id", currentUser.id);

    if (error) throw error;

    await loadMyListings();
    await loadProducts();

    notify(status === "active"
      ? "Listing is live again."
      : "Listing paused."
    );
  } catch (error) {
    showError(error, "Could not update listing.");
  }
}

async function deleteListing(id, imagePath) {
  if (!confirm("Delete this listing permanently?")) return;

  try {
    const { error } = await getClient().from("products")
      .delete()
      .eq("id", id)
      .eq("seller_id", currentUser.id);

    if (error) throw error;

    if (imagePath) {
      await getClient().storage.from("product-images").remove([imagePath]);
    }

    await loadMyListings();
    await loadProducts();

    notify("Listing deleted.");
  } catch (error) {
    showError(error, "Could not delete listing. Reserved items cannot be deleted.");
  }
}

/* =====================================================
   PROFILE
===================================================== */

async function loadProfile() {
  if (!profile) return;

  $("#profileLevel").value = profile.school_level || "SMA";
  $("#profileGrade").value = profile.grade || "";
  $("#profileSemester").value = profile.semester || "";
}

/* =====================================================
   PRODUCT UPLOAD
===================================================== */

async function uploadListing(event) {
  event.preventDefault();

  if (!currentUser || activeRole !== "seller") {
    notify("Switch to Seller mode first.");
    return;
  }

  if (!selectedPhoto) {
    notify("Please add a product photo.");
    return;
  }

  const button = event.submitter;
  setBusy(button, true, "PUBLISHING…");

  let imagePath = null;

  try {
    const sb = getClient();
    const file = selectedPhoto;

    const ext = (file.name.split(".").pop() || "jpg")
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "") || "jpg";

    imagePath = `${currentUser.id}/${crypto.randomUUID()}.${ext}`;

    const { error: uploadError } = await sb.storage
      .from("product-images")
      .upload(imagePath, file, {
        cacheControl: "3600",
        upsert: false,
        contentType: file.type
      });

    if (uploadError) throw uploadError;

    const { error } = await sb.from("products").insert({
      seller_id: currentUser.id,
      name: $("#itemName").value.trim(),
      category: $("#itemCategory").value,
      school_level: $("#itemLevel").value,
      grade: $("#itemGrade").value.trim(),
      condition: $("#itemCondition").value,
      price: Number($("#itemPrice").value),
      description: $("#itemDescription").value.trim(),
      image_path: imagePath,
      status: "active"
    });

    if (error) {
      await sb.storage.from("product-images").remove([imagePath]);
      throw error;
    }

    selectedPhoto = null;
    $("#sellForm").reset();
    $("#photoPreview").textContent = "＋";

    $("#categoryFilter").value = "All";
    $("#levelFilter").value = "All";
    $("#searchInput").value = "";
    activeLevel = "All";

    await loadProducts();
    setPage("home");

    notify("Your real listing has been published!");
  } catch (error) {
    showError(error, "Could not publish listing. Check the photo and database setup.");
  } finally {
    setBusy(button, false);
  }
}

/* =====================================================
   OFFERS
===================================================== */

async function sendOffer(event) {
  event.preventDefault();

  const p = products.find(x => x.id === currentDetailId);
  const amount = Number($("#offerAmount").value);

  if (!p) return;

  if (p.sellerId === currentUser.id) {
    notify("You cannot make an offer on your own item.");
    return;
  }

  if (!Number.isFinite(amount) || amount < 1000 || amount >= p.price) {
    notify("Enter an offer between Rp1,000 and the listed price.");
    return;
  }

  const button = event.submitter;
  setBusy(button, true, "SENDING…");

  try {
    const { error } = await getClient().from("offers").insert({
      product_id: p.id,
      buyer_id: currentUser.id,
      seller_id: p.sellerId,
      amount,
      status: "pending"
    });

    if (error) throw error;

    $("#offerBox").classList.add("hidden");
    notify("Offer sent to the seller for approval.");
  } catch (error) {
    showError(error, "Could not send offer.");
  } finally {
    setBusy(button, false);
  }
}

/* =====================================================
   PRODUCT DETAIL
===================================================== */

function showDetail(id) {
  const p = products.find(x => x.id === id);
  if (!p) return;

  currentDetailId = p.id;

  $("#productDetail").innerHTML = `
    <div class="detail-layout">
      <div class="detail-image">
        ${p.image
          ? `<img src="${escapeHTML(p.image)}" alt="${escapeHTML(p.name)}">`
          : `<div class="product-art">${escapeHTML(p.category)}</div>`
        }
      </div>

      <div class="detail-copy">
        <p class="eyebrow">${escapeHTML(p.category)} / ${escapeHTML(p.level)}</p>
        <h1>${escapeHTML(p.name)}</h1>
        <div class="detail-price">${money(p.price)}</div>

        <p>
          Condition: ${escapeHTML(p.condition)}<br>
          School level: ${escapeHTML(p.level)}<br>
          Grade: ${escapeHTML(p.grade || "Not specified")}<br>
          Seller: ${escapeHTML(p.seller)}
        </p>

        <p>${escapeHTML(p.desc || "No description provided.")}</p>

        <div class="detail-actions">
          <button class="solid-button" type="button" data-add="${p.id}">ADD TO CART ↗</button>
          <button class="row-action" type="button" id="makeOffer">MAKE AN OFFER</button>
        </div>

        <form class="offer-box hidden" id="offerBox">
          <label for="offerAmount">
            YOUR OFFER (RP)
            <input
              id="offerAmount"
              type="number"
              min="1000"
              max="${Math.max(1000, p.price - 1)}"
              step="1000"
              required
              placeholder="Enter your price"
            >
          </label>

          <div class="offer-box-actions">
            <button class="solid-button" type="submit">SEND OFFER ↗</button>
            <button class="row-action" type="button" id="cancelOffer">CANCEL</button>
          </div>

          <p class="offer-help">Your offer is a proposal only. The seller must approve it.</p>
        </form>

        <p class="product-meta">Chat unlocks after payment approval.</p>
      </div>
    </div>
  `;

  setPage("detail");
}

/* =====================================================
   ADMIN INTERFACE
===================================================== */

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

  const refresh = $("#adminRefresh");

  if (refresh && !refresh.dataset.listenerAdded) {
    refresh.dataset.listenerAdded = "true";
    refresh.addEventListener("click", loadAdminData);
  }
}

/* =====================================================
   ADMIN STYLING
===================================================== */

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

/* =====================================================
   ADMIN DASHBOARD DATA
===================================================== */

async function loadAdminData() {
  if (!currentUser || !isAdmin) return;

  createAdminInterface();

  const listingsBox = $("#adminListings");
  const paymentsBox = $("#adminPayments");

  listingsBox.innerHTML = '<p class="empty-state">Loading listings...</p>';
  paymentsBox.innerHTML = '<p class="empty-state">Loading payment submissions...</p>';

  try {
    await Promise.all([
      loadAdminListings(),
      loadAdminPayments()
    ]);
  } catch (error) {
    showError(error, "Could not load admin dashboard.");
  }
}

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

  $("#adminListingCount").textContent = `${listings.length} ITEMS`;

  if (!listings.length) {
    box.innerHTML = '<div class="empty-panel">No listings found.</div>';
    return;
  }

  box.innerHTML = listings.map(product => {
    const image = product.image_path
      ? getClient().storage.from("product-images").getPublicUrl(product.image_path).data.publicUrl
      : "";

    return `
      <div class="admin-card">
        <div class="list-row">
          <div class="list-thumb">
            ${image
              ? `<img src="${escapeHTML(image)}" alt="">`
              : escapeHTML(product.category || "Item")
            }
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
    box.innerHTML = '<div class="empty-panel">No payment proofs submitted yet.</div>';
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

  $("#adminPaymentCount").textContent = `${proofs.length} PAYMENTS`;

  const paymentCards = await Promise.all(proofs.map(async proof => {
    const order = orderMap.get(proof.order_id);
    const item = itemMap.get(proof.order_id);

    if (!order) return "";

    const buyerName = profileMap.get(order.buyer_id) || "Buyer";
    const sellerName = profileMap.get(order.seller_id) || "Seller";

    let imageUrl = "";

    if (proof.image_path) {
      const { data: signedImage, error: imageError } = await sb.storage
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
          <strong>${escapeHTML(item?.product_name || "Order item")}</strong>

          <p>Buyer: ${escapeHTML(buyerName)}</p>
          <p>Seller: ${escapeHTML(sellerName)}</p>
          <p>Order ID: ${escapeHTML(order.id)}</p>

          <strong>${money(order.total_price)}</strong>

          <p>Order status: ${escapeHTML(order.status.toUpperCase())}</p>
          <p>Proof status: ${escapeHTML(proof.status.toUpperCase())}</p>

          <p>
            Submitted:
            ${new Date(proof.uploaded_at).toLocaleString("id-ID")}
          </p>
        </div>

        ${imageUrl
          ? `
            <a href="${escapeHTML(imageUrl)}" target="_blank" rel="noopener">
              <img
                class="admin-proof-image"
                src="${escapeHTML(imageUrl)}"
                alt="Payment proof"
              >
            </a>
          `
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

/* =====================================================
   ADMIN PAYMENT APPROVAL — SINGLE LISTENER
===================================================== */

document.addEventListener("click", async event => {
  const button = event.target.closest("[data-admin-verify]");
  if (!button) return;

  if (!isAdmin) {
    notify("You do not have admin access.");
    return;
  }

  if (button.disabled) return;

  const orderId = button.dataset.adminVerify;
  const approve = button.dataset.approve === "true";

  const confirmation = approve
    ? "Approve this payment?"
    : "Reject this payment?";

  if (!confirm(confirmation)) return;

  const buttons = $$("#adminPayments [data-admin-verify]");
  buttons.forEach(btn => btn.disabled = true);

  try {
    const { error } = await getClient().rpc("verify_payment", {
      p_order_id: orderId,
      p_approve: approve
    });

    if (error) throw error;

    notify(approve ? "Payment approved!" : "Payment rejected!");

    await loadAdminData();
    await loadProducts();
    await loadOrders();
    await loadInbox();
  } catch (error) {
    showError(error, "Could not verify this payment.");
    buttons.forEach(btn => btn.disabled = false);
  }
});

/* =====================================================
   SESSION
===================================================== */

async function initializeSession() {
  try {
    const sb = getClient();

    const {
      data: { session },
      error
    } = await sb.auth.getSession();

    if (error) throw error;

    if (!session?.user) {
      currentUser = null;
      profile = null;
      activeRole = "buyer";
      isAdmin = false;

      renderAccount();
      setPage("landing");
      return;
    }

    currentUser = session.user;

    await loadProfileData();
    await loadCart(false);
    await loadInbox();

    renderAccount();
    setPage("home");
  } catch (error) {
    renderAccount();
    setPage("landing");
    showError(error, "Could not connect to SeniorShelf database.");
  }
}

/* =====================================================
   AUTH FORM
===================================================== */

$("#authForm").addEventListener("submit", async event => {
  event.preventDefault();

  const button = $("#authSubmit");
  setBusy(button, true, "PLEASE WAIT…");

  const email = $("#authUsername").value.trim().toLowerCase();
  const password = $("#authPassword").value;

  try {
    const sb = getClient();

    if (authMode === "signup") {
      const displayName = $("#authName").value.trim();
      const role = $("#authRole").value;

      const { data, error } = await sb.auth.signUp({
        email,
        password,
        options: {
          data: {
            display_name: displayName,
            active_role: role
          }
        }
      });

      if (error) throw error;
      if (!data.user) throw new Error("Could not create account.");

      if (!data.session) {
        closeAuth();
        notify("Account created. Confirm your email, then log in.");
        return;
      }

      const { error: profileError } = await sb.from("profiles").upsert({
        id: data.user.id,
        display_name: displayName,
        active_role: role,
        school_level: "SMA"
      });

      if (profileError) throw profileError;

      currentUser = data.user;
      await loadProfileData();
    } else {
      const { data, error } = await sb.auth.signInWithPassword({
        email,
        password
      });

      if (error) throw error;

      currentUser = data.user;
      await loadProfileData();
    }

    closeAuth();

    await loadCart(false);
    await loadInbox();

    renderAccount();
    setPage("home");

    notify("Welcome to SeniorShelf!");
  } catch (error) {
    showError(error, "Could not sign in. Check your email and password.");
  } finally {
    setBusy(button, false);
  }
});

/* =====================================================
   ROLE SWITCH
===================================================== */

$("#switchRole").addEventListener("click", async () => {
  if (!currentUser || !profile) return;

  const next = activeRole === "buyer" ? "seller" : "buyer";

  try {
    const { error } = await getClient().from("profiles")
      .update({ active_role: next })
      .eq("id", currentUser.id);

    if (error) throw error;

    activeRole = next;
    profile.active_role = next;

    renderAccount();

    notify("Switched to " + next.toUpperCase() + " mode.");

    setPage(next === "seller" ? "sell" : "home");
  } catch (error) {
    showError(error, "Could not switch role.");
  }
});

/* =====================================================
   LOGOUT
===================================================== */

$("#logout").addEventListener("click", async () => {
  try {
    if (messageChannel) {
      await getClient().removeChannel(messageChannel);
      messageChannel = null;
    }

    await getClient().auth.signOut();
  } catch (error) {
    showError(error, "Could not log out.");
  }

  currentUser = null;
  profile = null;
  products = [];
  cart = [];
  chats = [];
  activeRole = "buyer";
  activeChat = null;
  isAdmin = false;

  renderAccount();
  setPage("landing");

  notify("Logged out.");
});

/* =====================================================
   NAVIGATION EVENTS
===================================================== */

$("#landingLogin").onclick = () => openAuth("login");
$("#landingSignup").onclick = () => openAuth("signup");
$("#headerLogin").onclick = () => openAuth("login");
$("#headerSignup").onclick = () => openAuth("signup");

$("#authSwitch").addEventListener("click", e => {
  if (e.target.id === "switchToSignup") openAuth("signup");
  if (e.target.id === "switchToLogin") openAuth("login");
});

$$('[data-close="auth"]').forEach(el => {
  el.addEventListener("click", closeAuth);
});

document.addEventListener("keydown", e => {
  if (e.key === "Escape") closeAuth();
});

$$("[data-page]").forEach(button => {
  button.addEventListener("click", () => {
    activeLevel = "All";
    setPage(button.dataset.page);
  });
});

$$("[data-back]").forEach(button => {
  button.addEventListener("click", () => {
    setPage(button.dataset.back);
  });
});

$("#brand").addEventListener("click", e => {
  e.preventDefault();

  if (currentUser) setPage("home");
});

/* =====================================================
   PRODUCT FILTERS
===================================================== */

$("#searchInput").addEventListener("input", renderProducts);
$("#categoryFilter").addEventListener("change", renderProducts);

$("#levelFilter").addEventListener("change", () => {
  activeLevel = "All";
  renderProducts();
});

/* =====================================================
   PRODUCT GRID EVENTS
===================================================== */

$("#productGrid").addEventListener("click", e => {
  const add = e.target.closest("[data-add]");
  const detail = e.target.closest("[data-detail]");

  if (add) {
    e.stopPropagation();
    addToCart(add.dataset.add);
  } else if (detail) {
    showDetail(detail.dataset.detail);
  }
});

$("#productGrid").addEventListener("keydown", e => {
  if (
    (e.key === "Enter" || e.key === " ") &&
    e.target.matches("[data-detail]")
  ) {
    e.preventDefault();
    showDetail(e.target.dataset.detail);
  }
});

/* =====================================================
   CART EVENTS
===================================================== */

$("#cartItems").addEventListener("click", e => {
  const remove = e.target.closest("[data-remove]");

  if (remove) {
    removeFromCart(remove.dataset.remove);
  }
});

$("#cartSummary").addEventListener("click", e => {
  if (e.target.id === "checkout") checkout();
});

/* =====================================================
   ORDER EVENTS
===================================================== */

$("#ordersContent").addEventListener("submit", event => {
  if (event.target.matches(".payment-proof-form")) {
    uploadPaymentProof(event);
  }
});

$("#ordersContent").addEventListener("click", event => {
  const button = event.target.closest("[data-cancel-order]");

  if (button) {
    cancelOrder(button.dataset.cancelOrder);
  }
});

/* =====================================================
   INBOX EVENTS
===================================================== */

$("#inboxContent").addEventListener("click", async e => {
  if (e.target.closest("#backToInbox")) {
    if (messageChannel) {
      await getClient().removeChannel(messageChannel);
      messageChannel = null;
    }

    activeChat = null;
    renderInbox();
    return;
  }

  const btn = e.target.closest("[data-chat]");

  if (btn) {
    openChat(btn.dataset.chat);
  }
});

$("#inboxContent").addEventListener("submit", e => {
  if (e.target.id === "messageForm") {
    sendMessage(e);
  }
});

/* =====================================================
   SELLER LISTING EVENTS
===================================================== */

$("#myListings").addEventListener("click", e => {
  const edit = e.target.closest("[data-edit-product]");
  const toggle = e.target.closest("[data-toggle-product]");
  const del = e.target.closest("[data-delete-product]");

  if (edit) editListing(edit);

  if (toggle) {
    toggleListing(
      toggle.dataset.toggleProduct,
      toggle.dataset.status
    );
  }

  if (del) {
    deleteListing(
      del.dataset.deleteProduct,
      del.dataset.image
    );
  }
});

$("#sellerOffers").addEventListener("click", e => {
  const btn = e.target.closest("[data-offer-status]");

  if (btn) {
    respondToOffer(
      btn.dataset.offer,
      btn.dataset.offerStatus
    );
  }
});

/* =====================================================
   LEVEL FILTER
===================================================== */

$$("[data-level]").forEach(button => {
  button.addEventListener("click", () => {
    activeLevel = button.dataset.level;

    $("#levelFilter").value = activeLevel;
    $("#searchInput").value = "";

    setPage("home");
  });
});

/* =====================================================
   PROFILE SAVE
===================================================== */

$("#saveProfile").addEventListener("click", async () => {
  try {
    const patch = {
      school_level: $("#profileLevel").value,
      grade: $("#profileGrade").value.trim(),
      semester: $("#profileSemester").value
        ? Number($("#profileSemester").value)
        : null
    };

    const { error } = await getClient().from("profiles")
      .update(patch)
      .eq("id", currentUser.id);

    if (error) throw error;

    profile = { ...profile, ...patch };

    notify("School info saved!");
  } catch (error) {
    showError(error, "Could not save school info.");
  }
});

/* =====================================================
   PRODUCT PHOTO
===================================================== */

$("#itemPhoto").addEventListener("change", e => {
  const file = e.target.files?.[0];
  if (!file) return;

  if (!file.type.startsWith("image/")) {
    notify("Please select an image.");
    e.target.value = "";
    return;
  }

  if (file.size > 5 * 1024 * 1024) {
    notify("Choose a photo under 5 MB.");
    e.target.value = "";
    return;
  }

  selectedPhoto = file;

  const reader = new FileReader();

  reader.onload = () => {
    $("#photoPreview").innerHTML =
      `<img src="${reader.result}" alt="Product preview">`;
  };

  reader.readAsDataURL(file);
});

/* =====================================================
   SELL FORM
===================================================== */

$("#sellForm").addEventListener("submit", uploadListing);

/* =====================================================
   PRODUCT DETAIL EVENTS
===================================================== */

$("#productDetail").addEventListener("click", e => {
  if (e.target.closest("[data-add]")) {
    addToCart(e.target.closest("[data-add]").dataset.add);
  }

  if (e.target.closest("#makeOffer")) {
    $("#offerBox")?.classList.remove("hidden");
    $("#offerAmount")?.focus();
  }

  if (e.target.closest("#cancelOffer")) {
    $("#offerBox")?.classList.add("hidden");
  }
});

$("#productDetail").addEventListener("submit", e => {
  if (e.target.id === "offerBox") {
    sendOffer(e);
  }
});

/* =====================================================
   CHAT STYLING
===================================================== */

const chatStyle = document.createElement("style");

chatStyle.textContent = `
.chat-panel {
  padding: 12px 0 24px;
}

.chat-heading {
  padding: 18px 0;
  border-bottom: 1px solid var(--line);
}

.chat-heading p {
  font-size: 11px;
  color: var(--muted);
}

.message-list {
  height: min(48vh,480px);
  min-height: 220px;
  overflow: auto;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 18px 0;
}

.message-bubble {
  max-width: 78%;
  padding: 11px 13px;
  border: 1px solid var(--line);
  background: #fffdf7;
  overflow-wrap: anywhere;
}

.message-bubble p {
  font-size: 12px;
  line-height: 1.6;
  white-space: pre-wrap;
}

.message-bubble small {
  display: block;
  margin-top: 6px;
  color: var(--muted);
  font: 9px 'DM Mono', monospace;
}

.message-bubble.mine {
  align-self: flex-end;
  background: var(--blue-light);
}

.message-bubble.theirs {
  align-self: flex-start;
}

.message-form {
  display: flex;
  gap: 10px;
}

.message-form input {
  flex: 1;
  min-width: 0;
  border: 1px solid #d3d6ce;
  padding: 12px;
  background: #fffdf7;
  font: 12px 'DM Sans', sans-serif;
}

.message-form button:disabled {
  opacity: .6;
}

.fine-print {
  font-size: 10px;
  color: var(--muted);
  margin-top: 14px;
}
`;

document.head.appendChild(chatStyle);

/* =====================================================
   PAYMENT STYLING
===================================================== */

const paymentStyle = document.createElement("style");

paymentStyle.textContent = `
.order-card {
  border: 1px solid var(--line);
  padding: 18px;
  margin-bottom: 18px;
  background: #fffdf7;
}

.payment-section {
  border-top: 1px solid var(--line);
  margin-top: 16px;
  padding-top: 18px;
}

.payment-section h3 {
  font-size: 17px;
  margin-bottom: 8px;
}

.qris-wrapper {
  display: flex;
  justify-content: center;
  padding: 16px;
  margin: 14px 0;
  background: white;
  border: 1px solid var(--line);
}

.qris-image {
  width: 100%;
  max-width: 280px;
  height: auto;
  object-fit: contain;
}

.payment-proof-form {
  display: grid;
  gap: 12px;
  margin: 16px 0;
}

.payment-proof-form label {
  display: grid;
  gap: 8px;
  font-size: 10px;
  letter-spacing: 1px;
}

.payment-proof-form input {
  width: 100%;
  padding: 10px;
  border: 1px solid var(--line);
  background: white;
}

.payment-notice {
  border-top: 1px solid var(--line);
  padding-top: 16px;
  margin-top: 16px;
}

.payment-notice p {
  margin-top: 6px;
  font-size: 12px;
  color: var(--muted);
}
`;

document.head.appendChild(paymentStyle);

/* =====================================================
   INITIALIZE
===================================================== */

createAdminInterface();
renderAccount();
initializeSession();
