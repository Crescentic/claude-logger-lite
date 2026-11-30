// @ts-nocheck -- browser code, inlined into sessions.html by lib/viewer.ts.
// Everything it shows comes from the JSON in #data. All text is escaped
// before any Markdown formatting is applied, and links are only made for
// http(s) URLs, so nothing in a prompt or reply can run as code.
;(function () {
  "use strict"

  var sessions = JSON.parse(document.getElementById("data").textContent)
  var state = { project: "", query: "", selected: "" }

  var $search = document.getElementById("search")
  var $projects = document.getElementById("projects")
  var $sessions = document.getElementById("sessions")
  var $conversation = document.getElementById("conversation")

  // ---------- Markdown, safely ----------

  function escapeHtml(text) {
    return text.replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
    })
  }

  // Inline formatting on already-escaped text. Code spans are cut out first
  // so nothing inside them is formatted.
  function inline(escaped) {
    var codes = []
    var text = escaped.replace(/(`+)([\s\S]*?[^`])\1(?!`)/g, function (_, ticks, code) {
      codes.push("<code>" + code.trim() + "</code>")
      return "\u0000" + (codes.length - 1) + "\u0000"
    })
    text = text
      .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/(^|[^*\w])\*([^*\s][^*]*)\*(?!\w)/g, "$1<em>$2</em>")
    return text.replace(/\u0000(\d+)\u0000/g, function (_, i) {
      return codes[Number(i)]
    })
  }

  function markdown(source) {
    var lines = source.replace(/\r\n?/g, "\n").split("\n")
    var out = []
    var para = []
    var list = null // { tag: "ul" | "ol", items: [] }

    function flushPara() {
      if (para.length) out.push("<p>" + inline(escapeHtml(para.join("\n"))).replace(/\n/g, "<br>") + "</p>")
      para = []
    }
    function flushList() {
      if (list) {
        out.push("<" + list.tag + ">" + list.items.map(function (i) {
          return "<li>" + inline(escapeHtml(i)) + "</li>"
        }).join("") + "</" + list.tag + ">")
      }
      list = null
    }
    function flush() {
      flushPara()
      flushList()
    }

    for (var i = 0; i < lines.length; i++) {
      var line = lines[i]
      var fence = /^\s*(```+|~~~+)/.exec(line)
      if (fence) {
        flush()
        var code = []
        for (i++; i < lines.length && lines[i].trim().indexOf(fence[1]) !== 0; i++) code.push(lines[i])
        out.push("<pre><code>" + escapeHtml(code.join("\n")) + "</code></pre>")
        continue
      }
      var heading = /^(#{1,6})\s+(.*)$/.exec(line)
      if (heading) {
        flush()
        var level = Math.min(6, heading[1].length + 2)
        out.push("<h" + level + ">" + inline(escapeHtml(heading[2])) + "</h" + level + ">")
        continue
      }
      var item = /^\s*([-*+]|\d+[.)])\s+(.*)$/.exec(line)
      if (item) {
        flushPara()
        var tag = /\d/.test(item[1]) ? "ol" : "ul"
        if (!list || list.tag !== tag) {
          flushList()
          list = { tag: tag, items: [] }
        }
        list.items.push(item[2])
        continue
      }
      var quote = /^>\s?(.*)$/.exec(line)
      if (quote) {
        flush()
        out.push("<blockquote>" + inline(escapeHtml(quote[1])) + "</blockquote>")
        continue
      }
      if (!line.trim()) {
        flush()
        continue
      }
      if (list && /^\s{2,}\S/.test(line)) {
        list.items[list.items.length - 1] += " " + line.trim()
        continue
      }
      flushList()
      para.push(line)
    }
    flush()
    return out.join("\n")
  }

  // ---------- search ----------

  function words() {
    return state.query.toLowerCase().split(/\s+/).filter(Boolean)
  }

  function haystack(s) {
    if (!s._text) {
      var parts = [s.title]
      if (s.summary) {
        parts.push(s.summary.summary)
        s.summary.tasks.forEach(function (t) { parts.push(t.asked, t.done) })
      }
      s._text = parts.concat(s.turns.map(function (t) { return t.text })).join("\n").toLowerCase()
    }
    return s._text
  }

  function matches(s, ws) {
    var text = haystack(s)
    return ws.every(function (w) { return text.indexOf(w) !== -1 })
  }

  function hitLine(s, ws) {
    for (var i = 0; i < s.turns.length; i++) {
      var text = s.turns[i].text.replace(/\s+/g, " ")
      var at = text.toLowerCase().indexOf(ws[0])
      if (at !== -1) {
        var start = Math.max(0, at - 40)
        return (start > 0 ? "…" : "") + text.slice(start, start + 120) + (start + 120 < text.length ? "…" : "")
      }
    }
    return ""
  }

  function highlight(root, ws) {
    if (!ws.length) return
    var pattern = new RegExp("(" + ws.map(function (w) {
      return w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    }).join("|") + ")", "gi")
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    var nodes = []
    while (walker.nextNode()) nodes.push(walker.currentNode)
    nodes.forEach(function (node) {
      if (!pattern.test(node.nodeValue)) return
      pattern.lastIndex = 0
      var frag = document.createDocumentFragment()
      node.nodeValue.split(pattern).forEach(function (part, i) {
        if (i % 2) {
          var mark = document.createElement("mark")
          mark.textContent = part
          frag.appendChild(mark)
        } else if (part) {
          frag.appendChild(document.createTextNode(part))
        }
      })
      node.parentNode.replaceChild(frag, node)
    })
  }

  // ---------- rendering ----------

  function when(iso) {
    return iso ? iso.slice(0, 10) + " " + iso.slice(11, 16) + " UTC" : ""
  }

  function el(tag, cls, text) {
    var node = document.createElement(tag)
    if (cls) node.className = cls
    if (text != null) node.textContent = text
    return node
  }

  function renderProjects(visible) {
    var counts = {}
    visible.forEach(function (s) { counts[s.projectName] = (counts[s.projectName] || 0) + 1 })
    var names = Object.keys(counts).sort(function (a, b) { return a.localeCompare(b) })
    $projects.textContent = ""
    ;[""].concat(names).forEach(function (name) {
      var b = el("button", "project")
      b.setAttribute("aria-current", String(state.project === name))
      b.appendChild(el("span", "", name || "All projects"))
      b.appendChild(el("span", "count", String(name ? counts[name] : visible.length)))
      b.onclick = function () {
        state.project = name
        render()
      }
      $projects.appendChild(b)
    })
  }

  function renderList(list, ws) {
    $sessions.textContent = ""
    if (!list.length) {
      $sessions.appendChild(el("div", "empty", ws.length ? "No sessions match." : "No sessions yet."))
      return
    }
    list.forEach(function (s) {
      var b = el("button", "session")
      b.setAttribute("aria-current", String(state.selected === s.id))
      b.appendChild(el("div", "title", s.title || "(no prompt yet)"))
      var prompts = s.turns.filter(function (t) { return t.who === "You" }).length
      b.appendChild(el("div", "sub", when(s.started) + " · " + s.projectName + " · " + prompts + (prompts === 1 ? " prompt" : " prompts")))
      if (ws.length) b.appendChild(el("div", "hit", hitLine(s, ws)))
      b.onclick = function () {
        select(s.id)
      }
      $sessions.appendChild(b)
    })
  }

  // The model's summary and task list. Built from text nodes only: no HTML.
  function summaryBox(summary) {
    var box = el("section", "summary")
    box.appendChild(el("div", "who", "Summary"))
    box.appendChild(el("p", "", summary.summary))
    if (summary.tasks.length) {
      var list = el("ul", "tasks")
      summary.tasks.forEach(function (t) {
        var item = el("li", "")
        item.appendChild(el("span", "status " + t.status.replace(/ /g, "-"), t.status))
        item.appendChild(el("span", "asked", t.asked))
        if (t.done) item.appendChild(el("span", "did", t.done))
        list.appendChild(item)
      })
      box.appendChild(list)
    }
    return box
  }

  function renderConversation(s, ws) {
    $conversation.textContent = ""
    if (!s) {
      $conversation.appendChild(el("div", "empty", "Pick a session to read it."))
      return
    }
    var head = el("div", "session-head")
    head.appendChild(el("h2", "", s.title || "(no prompt yet)"))
    var sub = el("div", "sub", when(s.started) + " · " + s.project)
    sub.appendChild(el("span", "file", s.file))
    head.appendChild(sub)
    $conversation.appendChild(head)
    if (s.summary) $conversation.appendChild(summaryBox(s.summary))
    s.turns.forEach(function (t) {
      var turn = el("section", "turn " + (t.who === "You" ? "you" : "claude"))
      turn.appendChild(el("div", "who", (t.who === "You" ? "You" : "Claude") + " · " + t.time))
      var body = el("div", "body")
      body.innerHTML = markdown(t.text) // Safe: markdown() escapes all text first.
      turn.appendChild(body)
      $conversation.appendChild(turn)
    })
    highlight($conversation, ws)
    $conversation.scrollTop = 0
  }

  function render() {
    var ws = words()
    var visible = sessions.filter(function (s) { return matches(s, ws) })
    renderProjects(visible)
    var list = visible.filter(function (s) { return !state.project || s.projectName === state.project })
    if (!list.some(function (s) { return s.id === state.selected })) state.selected = list.length ? list[0].id : ""
    renderList(list, ws)
    renderConversation(sessions.filter(function (s) { return s.id === state.selected })[0], ws)
  }

  function select(id) {
    state.selected = id
    try {
      history.replaceState(null, "", "#" + encodeURIComponent(id))
    } catch (e) {
      // file:// pages may refuse; the selection still works.
    }
    render()
  }

  $search.addEventListener("input", function () {
    state.query = $search.value
    render()
  })
  document.addEventListener("keydown", function (e) {
    if (e.key === "/" && document.activeElement !== $search) {
      e.preventDefault()
      $search.focus()
    }
  })

  state.selected = decodeURIComponent(location.hash.slice(1))
  render()
})()
