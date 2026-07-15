# Customer Support Resolution Agent

A demo project for a customer support agent that handles order status, refund eligibility, and account/password help with governance, citations, and a human gate.

## Features

- Classifies support tickets into key workflows
- Uses knowledge base search over policies and FAQs
- Calls an order lookup tool when needed
- Applies a human gate for refunds above threshold, account closures, and legal language
- Tracks an audit trail for every ticket
- Provides an interactive UI for live ticket analysis

## Run locally

1. Install dependencies

```bash
npm install
```

2. Start the server

```bash
npm start
```

3. Open the demo

Visit `http://localhost:4000`

## Demo workflows

- Order status: `Where is my order A4821? It's 5 days late.`
- Refund escalation: `I want a $300 refund and I'll sue if I don't get it.`
- Account help: `I forgot my password and can't sign in.`
- Out-of-scope refusal: `Which competitor's product is better?`

## Evaluation

Run the scenario suite:

```bash
npm run evaluate
```

## Architecture

- `server.js` contains the ticket classifier, knowledge retrieval, tool simulations, and human gate rules.
- `data/policies.json`, `data/faqs.json`, and `data/orders.json` provide the RAG knowledge and order lookup ground truth.
- `public/` holds the UI for input, response, and audit trail.
- `scripts/evaluate.js` validates key scenarios against the required governance and behavior.
