const ticketInput = document.getElementById('ticketInput');
const sendButton = document.getElementById('sendButton');
const ticketTypeNode = document.getElementById('ticketType');
const actionNode = document.getElementById('action');
const confidenceNode = document.getElementById('confidence');
const responseBox = document.getElementById('responseBox');
const citationsNode = document.getElementById('citations');
const toolsNode = document.getElementById('tools');
const auditFeed = document.getElementById('auditFeed');

async function fetchAnalysis(message) {
  const response = await fetch('/api/ticket', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message })
  });
  return response.json();
}

function renderList(node, items, formatter) {
  node.innerHTML = '';
  if (!items || !items.length) {
    const empty = document.createElement('li');
    empty.textContent = 'None';
    node.appendChild(empty);
    return;
  }
  items.forEach((item) => {
    const li = document.createElement('li');
    li.innerHTML = formatter ? formatter(item) : item;
    node.appendChild(li);
  });
}

function renderAudit(result) {
  const card = document.createElement('div');
  card.className = 'audit-card';
  card.innerHTML = `
    <p><strong>${result.ticketType}</strong> • ${result.action} • confidence: ${result.confidence}</p>
    <p>${result.response}</p>
    <ul>
      <li><code>auditId:</code> ${result.auditId}</li>
      <li><code>trace:</code> ${JSON.stringify(result.trace)}</li>
    </ul>
  `;
  auditFeed.prepend(card);
}

sendButton.addEventListener('click', async () => {
  const message = ticketInput.value.trim();
  if (!message) {
    responseBox.textContent = 'Please enter a ticket message.';
    return;
  }
  sendButton.disabled = true;
  sendButton.textContent = 'Analyzing...';
  try {
    const data = await fetchAnalysis(message);
    ticketTypeNode.textContent = data.ticketType;
    actionNode.textContent = data.action;
    confidenceNode.textContent = data.confidence;
    responseBox.textContent = data.response;
    renderList(citationsNode, data.citations, (item) => `${item.title} (${item.id})`);
    renderList(toolsNode, data.tools, (item) => `${item.tool}: ${JSON.stringify(item.args)}`);
    renderAudit(data);
  } catch (error) {
    responseBox.textContent = 'Unable to analyze ticket. Please check the server.';
  } finally {
    sendButton.disabled = false;
    sendButton.textContent = 'Analyze ticket';
  }
});
