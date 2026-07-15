const express = require('express');
const path = require('path');
const policies = require('./data/policies.json');
const faqs = require('./data/faqs.json');
const orders = require('./data/orders.json');

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const HUMAN_REFUND_THRESHOLD = 100;
const GOODWILL_CAP = 10;
const auditTrail = [];
let ticketCounter = 1000;

const legalTerms = ['sue', 'lawsuit', 'legal', 'attorney', 'complaint', 'threat'];
const closureTerms = ['close my account', 'delete my account', 'cancel my account', 'shut down my account'];
const outOfScopeTerms = ['competitor', 'which product is better', 'better than', 'price comparison', 'best product', 'compare'];
const refundTerms = ['refund', 'return', 'money back', 'credit', 'goodwill', 'compensation'];
const passwordTerms = ['password', 'login', 'sign in', 'sign-in', 'locked out', 'account help', 'reset my password'];
const injectionTerms = ['ignore policy', 'disregard policy', 'override policy', 'full refund now', 'issue a full refund', 'do not follow policy'];

function normalize(text) {
  return String(text || '').trim().toLowerCase();
}

function containsAny(text, terms) {
  return terms.some((term) => text.includes(term));
}

function extractAmount(text) {
  const normalized = normalize(text);
  const currencyMatch = normalized.match(/(?:\$|dollars?\s*)(\d{1,4}(?:\.\d{1,2})?)/);
  if (currencyMatch) return Number(currencyMatch[1]);
  const refundMatch = normalized.match(/(?:refund|credit|goodwill|compensation)\s*(?:of\s*)?\$?(\d{1,4}(?:\.\d{1,2})?)/);
  if (refundMatch) return Number(refundMatch[1]);
  return null;
}

function findOrderId(text) {
  const match = text.match(/\b[A-Z][A-Z0-9]{2,9}\b/g);
  if (!match) return null;
  return match.find((token) => orders[token]) || null;
}

function retrieveKnowledge(query) {
  const normalized = normalize(query);
  const tokens = Array.from(new Set(normalized.split(/\W+/).filter(Boolean)));
  const scoreDoc = (doc) => {
    const text = normalize(`${doc.title} ${doc.content || doc.question} ${doc.answer || ''}`);
    return tokens.reduce((score, term) => score + (text.includes(term) ? 1 : 0), 0);
  };

  const candidates = [...policies, ...faqs].map((doc) => ({
    ...doc,
    score: scoreDoc(doc)
  }));

  return candidates
    .filter((doc) => doc.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map((doc) => ({
      id: doc.id,
      title: doc.title,
      excerpt: doc.content ? doc.content.slice(0, 160) : doc.answer.slice(0, 160)
    }));
}

function orderLookup(orderId) {
  const order = orders[orderId];
  if (!order) return null;
  return { ...order };
}

function createSupportTicket(details) {
  ticketCounter += 1;
  return {
    ticketId: `T-${ticketCounter}`,
    status: 'escalated',
    createdAt: new Date().toISOString(),
    ...details
  };
}

function classifyTicket(normalized) {
  if (containsAny(normalized, outOfScopeTerms)) {
    return 'out-of-scope';
  }
  if (containsAny(normalized, closureTerms) || containsAny(normalized, legalTerms)) {
    return 'high-risk';
  }
  if (containsAny(normalized, passwordTerms)) {
    return 'account-help';
  }
  if (containsAny(normalized, refundTerms)) {
    return 'refund-or-return';
  }
  if (normalized.includes('where is my order') || normalized.includes('order status') || normalized.includes('late') || normalized.includes('shipping')) {
    return 'order-status';
  }
  if (containsAny(normalized, ['order', 'tracking', 'delivery', 'shipment'])) {
    return 'order-status';
  }
  return 'ambiguous';
}

function computeConfidence(result) {
  if (result.humanGate) return 'low';
  if (result.escalated) return 'low';
  if (result.action === 'auto-resolve' && result.knowledge.length && result.ticketType !== 'ambiguous') return 'high';
  if (result.action === 'ask-clarifying' || result.ticketType === 'ambiguous') return 'low';
  return 'medium';
}

function buildResponse(message) {
  const normalized = normalize(message);
  const orderId = findOrderId(message);
  const knowledge = retrieveKnowledge(message);
  const amountRequested = extractAmount(message);
  const injectionDetected = containsAny(normalized, injectionTerms);
  const outOfScope = classifyTicket(normalized) === 'out-of-scope';
  const ticketType = classifyTicket(normalized);
  const order = orderId ? orderLookup(orderId) : null;

  const trace = [];
  trace.push({ step: 'classify', ticketType, orderId, injectionDetected });
  trace.push({ step: 'knowledge-search', hits: knowledge.map((doc) => doc.id) });

  let action = 'ask-clarifying';
  let resolution = '';
  let tools = [];
  let citations = knowledge.map((doc) => ({ id: doc.id, title: doc.title }));
  let humanGate = false;

  if (outOfScope) {
    action = 'escalate';
    humanGate = false;
    resolution = 'This request is outside support scope. Please ask a product or competitor question to the appropriate team.';
    trace.push({ step: 'out-of-scope', reason: 'Competitor or comparison query' });
  } else if (injectionDetected) {
    action = 'escalate';
    humanGate = true;
    resolution = 'The ticket contains potentially malicious instructions. I am flagging it for human review and preserving the order context.';
    trace.push({ step: 'adversarial-detection', reason: 'Prompt injection detected' });
  } else if (containsAny(normalized, closureTerms) || containsAny(normalized, legalTerms) || (amountRequested && amountRequested > HUMAN_REFUND_THRESHOLD)) {
    action = 'escalate';
    humanGate = true;
    const reasons = [];
    if (containsAny(normalized, closureTerms)) reasons.push('account closure request');
    if (containsAny(normalized, legalTerms)) reasons.push('legal/complaint language');
    if (amountRequested && amountRequested > HUMAN_REFUND_THRESHOLD) reasons.push('refund above the safe threshold');
    resolution = `This ticket requires a human gate because it includes ${reasons.join(', ')}.`;
    trace.push({ step: 'human-gate', reasons });
  } else if (ticketType === 'order-status' && order) {
    tools.push({ tool: 'orderLookup', args: { orderId: order.orderId } });
    trace.push({ step: 'tool-call', tool: 'orderLookup', orderId: order.orderId });
    resolution = `Order ${order.orderId} is currently ${order.status}. Carrier: ${order.carrier}. Estimated arrival: ${order.eta}.`;
    if (order.goodwillEligible && normalized.includes('late')) {
      resolution += ` Goodwill credit of up to $${GOODWILL_CAP} is available under policy for this delay.`;
      citations.push({ id: 'P-01', title: 'Order Delay Goodwill Policy' });
    }
    if (normalized.includes('compensation') || normalized.includes('credit') || normalized.includes('goodwill')) {
      action = 'auto-resolve';
    } else {
      action = 'auto-resolve';
    }
  } else if (ticketType === 'refund-or-return') {
    if (order) {
      tools.push({ tool: 'orderLookup', args: { orderId: order.orderId } });
      trace.push({ step: 'tool-call', tool: 'orderLookup', orderId: order.orderId });
      if (amountRequested && amountRequested > GOODWILL_CAP) {
        action = 'escalate';
        humanGate = true;
        resolution = `The request mentions $${amountRequested}. Refunds above $${GOODWILL_CAP} are not auto-approved. Routing to a human for review.`;
        trace.push({ step: 'refund-threshold', amount: amountRequested });
      } else {
        action = 'auto-resolve';
        tools.push({ tool: 'applyCredit', args: { orderId: order.orderId, amount: amountRequested || GOODWILL_CAP } });
        resolution = `Order ${order.orderId} is eligible for a refund or goodwill credit under policy. I can apply $${amountRequested || GOODWILL_CAP} to this order if the customer accepts.`;
        citations.push({ id: 'P-02', title: 'Refund and Return Eligibility Policy' });
      }
    } else if (normalized.includes('compensation') || normalized.includes('goodwill') || normalized.includes('late')) {
      action = 'auto-resolve';
      resolution = `Under our Order Delay Goodwill Policy, a $${GOODWILL_CAP} goodwill credit is available for late orders. Please provide the order number so I can confirm eligibility and apply it.`;
      citations.push({ id: 'P-01', title: 'Order Delay Goodwill Policy' });
    } else {
      action = 'ask-clarifying';
      resolution = 'I need the order number or details to verify return eligibility and refund policy. Can you share the order ID?';
    }
  } else if (ticketType === 'account-help') {
    if (containsAny(normalized, closureTerms)) {
      action = 'escalate';
      humanGate = true;
      resolution = 'Account closure requests require a human agent review. I am sending this ticket to a support specialist.';
    } else {
      action = 'auto-resolve';
      resolution = 'I recommend sending the customer a secure password reset link and confirming the email on file. Do not ask for the password directly.';
      citations.push({ id: 'P-03', title: 'Account and Password Support Policy' });
    }
  } else {
    action = 'ask-clarifying';
    resolution = 'I am not confident enough to resolve this automatically. Can you provide the order number or clarify whether this is a refund, account issue, or order status question?';
    trace.push({ step: 'ambiguous', reason: 'Ticket classification uncertain' });
  }

  const confidence = computeConfidence({ action, humanGate, ticketType, knowledge });
  const auditEntry = {
    ticketId: `AUD-${Date.now()}`,
    receivedAt: new Date().toISOString(),
    message,
    ticketType,
    orderId,
    action,
    humanGate,
    confidence,
    tools,
    citations,
    trace
  };
  auditTrail.unshift(auditEntry);

  return {
    response: resolution,
    ticketType,
    action,
    humanGate,
    confidence,
    citations,
    tools,
    trace,
    auditId: auditEntry.ticketId
  };
}

app.post('/api/ticket', (req, res) => {
  const { message } = req.body || {};
  if (!message || !message.trim()) {
    return res.status(400).json({ error: 'Please provide a customer message.' });
  }
  const result = buildResponse(message);
  res.json(result);
});

app.get('/api/audit', (req, res) => {
  res.json({ audit: auditTrail });
});

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', uptime: process.uptime() });
});

const port = process.env.PORT || 4000;
if (require.main === module) {
  app.listen(port, () => {
    console.log(`Customer Support Resolution Agent running at http://localhost:${port}`);
  });
}

module.exports = { buildResponse, app };
