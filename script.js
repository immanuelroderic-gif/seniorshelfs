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