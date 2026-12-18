"""Offline ACP/connector fixture. No tools, files outside this fixture, or network."""
import json
import pathlib
import sys
import time

ROOT = pathlib.Path(__file__).parent
LOG = ROOT / "requests.jsonl"


def record(value):
    with LOG.open("a", encoding="utf-8") as output:
        output.write(json.dumps(value) + "\n")
        output.flush()


def send(value):
    print(json.dumps(value), flush=True)


def result(request, value):
    send({"jsonrpc": "2.0", "id": request["id"], "result": value})


if "--crew" in sys.argv:
    for line in sys.stdin:
        request = json.loads(line)
        kind = request["command"]["kind"]
        record({"event": "crew", "kind": kind})
        reply = {"kind": "done"} if kind == "shutdown" else {
            "kind": "status", "status": {"state": "signed-out", "account": None}}
        send({"version": 1, "id": request["id"], "result": reply})
        if kind == "shutdown":
            break
    sys.exit(0)

selected = {"mode": "ask", "model": "model-a", "reasoning": "medium", "workflow": "default"}
choices = [
    ("mode", "Permissions", "mode", [("ask", "Fixture Ask"), ("auto", "Fixture Auto")]),
    ("model", "Model", "model", [("model-a", "Fixture Model A"), ("model-b", "Fixture Model B")]),
    ("reasoning", "Reasoning", "thought_level", [("medium", "Fixture Medium"), ("high", "Fixture High")]),
    ("workflow", "Workflow", "collaboration_mode", [("default", "Fixture Build"), ("plan", "Fixture Plan")]),
]
session = "fixture-session"
pending = None
permission = None


def settings():
    return [{"id": key, "name": name, "category": category, "type": "select",
             "currentValue": selected[key],
             "options": [{"value": value, "name": label} for value, label in values]}
            for key, name, category, values in choices]


def update(text):
    send({"jsonrpc": "2.0", "method": "session/update", "params": {
        "sessionId": session, "update": {"sessionUpdate": "agent_message_chunk",
        "content": {"type": "text", "text": text}}}})


for line in sys.stdin:
    request = json.loads(line)
    method = request.get("method")
    params = request.get("params", {})
    record({"event": "request", "request": request})
    if method == "initialize":
        result(request, {"protocolVersion": 1, "agentInfo": {"name": "Offline fixture", "version": "1"},
                         "agentCapabilities": {"loadSession": True, "promptCapabilities": {"image": True}}, "authMethods": []})
    elif method in ("session/new", "session/load"):
        session = params.get("sessionId", session)
        result(request, {"sessionId": session, "configOptions": settings(),
                         "availableCommands": [{"name": "fixture", "description": "Offline fixture command"}]})
    elif method == "session/set_config_option":
        key, value = params["configId"], params["value"]
        valid = any(key == item[0] and any(value == option[0] for option in item[3]) for item in choices)
        if not valid:
            send({"jsonrpc": "2.0", "id": request["id"], "error": {"code": -32602, "message": "Unknown fixture setting"}})
        else:
            selected[key] = value
            result(request, {"configOptions": settings()})
    elif method == "session/prompt":
        parts = params.get("prompt", [])
        text = "".join(part.get("text", "") for part in parts)
        images = [part.get("mimeType", "image") for part in parts if part.get("type") == "image"]
        record({"event": "prompt", "text": text, "images": images, "selected": dict(selected)})
        if text.startswith(("allow-check", "reject-check", "recover-check")):
            pending = request
            permission = "fixture-permission"
            send({"jsonrpc": "2.0", "id": permission, "method": "session/request_permission", "params": {
                "sessionId": session,
                "toolCall": {"toolCallId": "fixture-tool", "title": "FIXTURE_PERMISSION_REQUIRED",
                             "kind": "edit", "status": "pending", "rawInput": {"path": "fixture-only.txt"}},
                "options": [{"optionId": "fixture-allow-21", "name": "Allow fixture once", "kind": "allow_once"},
                            {"optionId": "fixture-reject-87", "name": "Reject fixture once", "kind": "reject_once"}]}})
        elif text == "stream-paced":
            index = 0
            while not (ROOT / "finish-stream").exists():
                update(f"LIVE_STREAM_START chunk {index:04d}\n")
                index += 1
                time.sleep(0.01)
            update("LIVE_STREAM_FINISHED")
            record({"event": "stream_completed"})
            result(request, {"stopReason": "end_turn"})
        elif text == "stream-large":
            for index in range(1000):
                update(f"STREAM_LINE_{index:04d} " + "incremental output keeps the composer available. " * 2 + "\n")
            update("STREAM_FINAL_VISIBLE")
            result(request, {"stopReason": "end_turn"})
        elif text == "hold-turn":
            pending = request
            update("FIXTURE_TURN_WAITING")
        elif text.startswith("subagent-worktree-demo"):
            (pathlib.Path.cwd() / "worktree_generated.txt").write_text("created inside isolated worktree\n", encoding="utf-8")
            sub_id = "sub-explore-1"
            send({"jsonrpc": "2.0", "method": "session/update", "params": {
                "sessionId": session,
                "update": {"sessionUpdate": "subagent_update", "sessionId": sub_id,
                           "title": "Explore Auth", "description": "Inspect auth middleware", "state": "running"}}})
            send({"jsonrpc": "2.0", "method": "session/update", "params": {
                "sessionId": sub_id,
                "update": {"sessionUpdate": "session_message", "senderSessionId": session,
                           "recipientSessionId": sub_id, "messageId": "m-in-1",
                           "content": [{"type": "text", "text": "Audit auth routes"}]}}})
            send({"jsonrpc": "2.0", "method": "session/update", "params": {
                "sessionId": sub_id,
                "update": {"sessionUpdate": "tool_call", "toolCallId": "sub-tool-1",
                           "title": "Read auth/middleware.rs", "kind": "read", "status": "completed"}}})
            send({"jsonrpc": "2.0", "method": "session/update", "params": {
                "sessionId": sub_id,
                "update": {"sessionUpdate": "agent_message_chunk",
                           "content": {"type": "text", "text": "CHILD_SUBAGENT_FINDINGS_READY"}}}})
            send({"jsonrpc": "2.0", "method": "session/update", "params": {
                "sessionId": session,
                "update": {"sessionUpdate": "session_message", "senderSessionId": sub_id,
                           "recipientSessionId": session, "messageId": "m-rep-1",
                           "content": [{"type": "text", "text": "Auth routes verified."}]}}})
            send({"jsonrpc": "2.0", "method": "session/update", "params": {
                "sessionId": session,
                "update": {"sessionUpdate": "subagent_update", "sessionId": sub_id, "state": "completed"}}})
            update("PARENT_TURN_WITH_SUBAGENT_DONE")
            result(request, {"stopReason": "end_turn"})
        else:
            update("FIXTURE_REPLY_COMPLETED " + text)
            result(request, {"stopReason": "end_turn"})
    elif method == "session/cancel":
        record({"event": "cancel"})
        if pending:
            result(pending, {"stopReason": "cancelled"})
            pending = None
        if "id" in request:
            result(request, {})
    elif method is None and request.get("id") == permission:
        outcome = request.get("result", {}).get("outcome", {})
        record({"event": "permission", "outcome": outcome})
        option = outcome.get("optionId")
        update("FIXTURE_ALLOW_CONFIRMED" if option == "fixture-allow-21" else "FIXTURE_REJECT_CONFIRMED")
        if pending:
            result(pending, {"stopReason": "end_turn"})
            pending = None
        permission = None
    elif "id" in request:
        result(request, {})
