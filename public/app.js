const form = document.getElementById("lead-form");
const statusNode = document.getElementById("form-status");
const submitButton = document.getElementById("submit-button");
const phoneInput = document.getElementById("phone");

let visitorToken = null;
let source = "direct";
let referrer = null;
let rawReferrer = null;

function formatUzbekPhone(value) {
  const digits = String(value || "").replace(/\D/g, "");
  if (!digits) {
    return "";
  }

  const normalized = digits.startsWith("998") ? digits.slice(0, 12) : `998${digits}`.slice(0, 12);
  const groups = [
    normalized.slice(0, 3),
    normalized.slice(3, 5),
    normalized.slice(5, 8),
    normalized.slice(8, 10),
    normalized.slice(10, 12)
  ].filter(Boolean);

  return `+${groups.join(" ")}`;
}

async function loadContext() {
  const query = window.location.search || "";
  const response = await fetch(`/api/form-context${query}`);
  if (!response.ok) {
    throw new Error("Could not initialize form context.");
  }

  const data = await response.json();
  visitorToken = data.visitorToken;
  source = data.source;
  referrer = data.referrer;
  rawReferrer = data.rawReferrer;
}

async function submitLead(event) {
  event.preventDefault();

  const formData = new FormData(form);
  const payload = {
    name: formData.get("name"),
    surname: formData.get("surname"),
    phone: formatUzbekPhone(formData.get("phone")),
    description: formData.get("description"),
    visitorToken,
    source,
    referrer,
    rawReferrer
  };

  submitButton.disabled = true;
  statusNode.textContent = "Sending...";

  try {
    const response = await fetch("/api/submit", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify(payload)
    });

    const result = await response.json();
    if (!response.ok) {
      throw new Error(result.error || "Submission failed.");
    }

    form.reset();
    statusNode.textContent = "Application sent successfully.";
  } catch (error) {
    statusNode.textContent = error.message;
  } finally {
    submitButton.disabled = false;
  }
}

loadContext().catch((error) => {
  statusNode.textContent = error.message;
});

phoneInput.addEventListener("input", (event) => {
  event.target.value = formatUzbekPhone(event.target.value);
});

form.addEventListener("submit", submitLead);
