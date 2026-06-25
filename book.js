const form = document.getElementById('inquiry-form');
const dateInput = document.getElementById('in-date');
const dateStatus = document.getElementById('date-status');
const successCard = document.getElementById('success-card');

async function loadPolicy() {
  try {
    const s = await fetch('/api/settings').then((r) => r.json());
    document.getElementById('policy-list').innerHTML = `
      <li>≥${s.fullRefundDays} days before: 100% refund</li>
      <li>${s.partialRefundDays}–${s.fullRefundDays} days: ${s.partialRefundPercent}% refund</li>
      <li>&lt;${s.partialRefundDays} days: deposit non-refundable</li>
    `;
  } catch { /* server offline */ }
}

dateInput.addEventListener('change', async () => {
  const date = dateInput.value;
  if (!date) return;
  try {
    const res = await fetch(`/api/availability/check/${date}`);
    const data = await res.json();
    dateStatus.classList.remove('hidden', 'available', 'unavailable');
    if (data.available) {
      dateStatus.textContent = '✅ This date is available!';
      dateStatus.classList.add('available');
    } else {
      dateStatus.textContent = '❌ This date is already booked or blocked';
      dateStatus.classList.add('unavailable');
    }
  } catch {
    dateStatus.classList.add('hidden');
  }
});

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = document.getElementById('submit-inquiry');
  btn.disabled = true;
  btn.textContent = 'Sending...';

  const pkg = document.querySelector('input[name="pkg"]:checked')?.value;

  try {
    const res = await fetch('/api/inquire', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: document.getElementById('in-name').value,
        email: document.getElementById('in-email').value,
        weddingDate: document.getElementById('in-date').value,
        message: document.getElementById('in-message').value,
        package: pkg,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);

    form.classList.add('hidden');
    document.querySelector('.packages-card').classList.add('hidden');
    successCard.classList.remove('hidden');

    if (data.dateAvailable === false) {
      document.getElementById('success-msg').textContent =
        'Inquiry sent! Note: your date may be taken — Matthew will confirm availability and send a quote.';
    }
  } catch (err) {
    btn.disabled = false;
    btn.textContent = 'Send Inquiry';
    alert(err.message || 'Could not send inquiry');
  }
});

const minDate = new Date();
minDate.setDate(minDate.getDate() + 1);
dateInput.min = minDate.toISOString().slice(0, 10);

loadPolicy();
