# Domain modules

Each domain is mounted from `api.router.ts`. The `*.router.ts` files contain the current HTTP handlers and request-level orchestration; shared domain workflows and infrastructure operations are in `app/services/`. This is the first integrated API implementation. As the project grows, individual handler logic can be split into dedicated controllers and module services without changing the public route contract.
