# Citizen Development Agent

Business users describe a change in plain English. An agent turns it into a Jira story grounded in the company's
knowledge base, a person approves it, and the agent builds it as a reviewed pull request with a live preview.
Testers raise bugs in Jira, and the same agent fixes them. The same knowledge base powers the customer help chatbot.

The client application it changes is [abc-marketplace](https://github.com/nareshagarwalTech/abc-marketplace)
(ABC Co, a fictional device re-commerce company; all data is synthetic).

**Live demo:** https://citizen-dev-agent.vercel.app. Its Architecture page explains the design, the agents, the
guardrails and the known gaps.

## Components

| Component | Purpose |
| --- | --- |
| Console (Next.js) | Request intake, story review, live run trace, eval dashboard, audit |
| Orchestrator | Deterministic state machine; each step is an agent; humans own the gates |
| Knowledge base indexer | Indexes `abc-marketplace/kb/` into Postgres (pgvector + full-text) |
| Chatbot API | Customer help answers with citations, customer-audience docs only |
| Jira / GitHub adapters | Stories, bugs, webhooks, pull requests |
| Evals | Story quality, hidden acceptance tests, bug fixes, chatbot accuracy, safety |
