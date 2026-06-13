// ============================================================
// INJECTED.JS - Chạy trong MAIN WORLD của Facebook
// Hook fetch & XHR nâng cao để bắt chính xác doc_id và variables
// ============================================================

(function() {
  delete window.WebTransport;
  console.log("[FB Auto Poster] Injecting API interceptor and forcing WebSocket...");

  function handleGraphQLRequest(bodyText) {
    try {
      const params = new URLSearchParams(bodyText);
      let mutations = [];

      if (params.has("doc_id") && params.has("variables")) {
        mutations.push({
          docId: params.get("doc_id"),
          variablesStr: params.get("variables"),
          name: params.get("fb_api_req_friendly_name") || "UnknownMutation"
        });
      }

      if (params.has("queries")) {
        try {
          const queries = JSON.parse(params.get("queries"));
          Object.values(queries).forEach(q => {
            if (q.doc_id && q.variables) {
              mutations.push({
                docId: q.doc_id,
                variablesStr: typeof q.variables === 'string' ? q.variables : JSON.stringify(q.variables),
                name: q.fb_api_req_friendly_name || "BatchedMutation"
              });
            }
          });
        } catch (e) {}
      }

      mutations.forEach(m => {
        if (m.name.includes("Mutation") || m.name.includes("Create") || m.name.includes("Publish")) {
          handleCapturedMutation(m.docId, m.variablesStr, m.name);
        }
      });
    } catch (e) {}
  }

  function handleCapturedMutation(docId, variablesStr, mutationName) {
    try {
      const variables = JSON.parse(variablesStr);
      console.log(`[FB Auto Poster] Captured ${mutationName}! docId: ${docId}`, { variables });
      
      window.postMessage({
        type: "FB_POST_MUTATION_CAPTURED",
        docId,
        mutationName,
        variables
      }, "*");
    } catch (e) {}
  }

  // ===== 1. Hook window.fetch =====
  const originalFetch = window.fetch;
  window.fetch = async function(...args) {
    let url = "";
    let bodyText = "";

    try {
      if (args[0]) {
        if (typeof args[0] === "string") {
          url = args[0];
          const options = args[1] || {};
          if (options.body) {
            if (typeof options.body === "string") {
              bodyText = options.body;
            } else if (options.body instanceof URLSearchParams) {
              bodyText = options.body.toString();
            } else if (options.body instanceof FormData) {
              const params = new URLSearchParams();
              for (const [key, value] of options.body.entries()) {
                if (typeof value === "string") params.append(key, value);
              }
              bodyText = params.toString();
            }
          }
        } else if (typeof args[0] === "object") {
          url = args[0].url || "";
          if (args[0].clone) {
            try {
              const clonedReq = args[0].clone();
              bodyText = await clonedReq.text();
            } catch (e) {}
          }
        }
      }
    } catch (err) {}

    const response = await originalFetch.apply(this, args);

    if (url.includes("/api/graphql/") && bodyText) {
      handleGraphQLRequest(bodyText);
    }

    return response;
  };

  // ===== 2. Hook XMLHttpRequest =====
  const originalSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function(body) {
    try {
      let bodyText = "";
      if (body) {
        if (typeof body === "string") {
          bodyText = body;
        } else if (body instanceof URLSearchParams) {
          bodyText = body.toString();
        } else if (body instanceof FormData) {
          const params = new URLSearchParams();
          for (const [key, value] of body.entries()) {
            if (typeof value === "string") params.append(key, value);
          }
          bodyText = params.toString();
        }
      }
      
      if (bodyText && bodyText.includes("doc_id")) {
        handleGraphQLRequest(bodyText);
      }
    } catch (err) {}
    return originalSend.apply(this, arguments);
  };
})();
