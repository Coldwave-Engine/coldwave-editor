"""JSON text changed in place: a value is set where it stands, so the file keeps its
formatting, its order and its line endings. Used by the branding step (`fork_branding.py`)."""

import json
import re


def _newline(text: str) -> str:
    return "\r\n" if "\r\n" in text else "\n"


def _unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f"Duplicate JSON key after branding: {key!r}")
        result[key] = value
    return result


def _json(text: str):
    return json.loads(text, object_pairs_hook=_unique_object)


def _json_locations(text: str):
    """Locate values so editing a few settings preserves surrounding formatting."""
    decoder = json.JSONDecoder()
    locations = {}

    def whitespace(pos):
        while pos < len(text) and text[pos].isspace():
            pos += 1
        return pos

    def visit(pos, path):
        pos = whitespace(pos)
        start = pos
        if text[pos] == "{":
            pos = whitespace(pos + 1)
            while text[pos] != "}":
                key, pos = decoder.raw_decode(text, pos)
                pos = whitespace(pos)
                if text[pos] != ":":
                    raise ValueError("Expected a JSON object property")
                pos = whitespace(visit(pos + 1, path + (key,)))
                if text[pos] == ",":
                    pos = whitespace(pos + 1)
                else:
                    break
            pos += 1
        elif text[pos] == "[":
            pos = whitespace(pos + 1)
            index = 0
            while text[pos] != "]":
                pos = whitespace(visit(pos, path + (index,)))
                index += 1
                if text[pos] == ",":
                    pos = whitespace(pos + 1)
                else:
                    break
            pos += 1
        else:
            _, pos = decoder.raw_decode(text, pos)
        locations[path] = (start, pos)
        return pos

    _json(text)
    visit(0, ())
    return locations


def _set_json(text: str, path: tuple, value) -> str:
    locations = _json_locations(text)
    encoded = json.dumps(value, ensure_ascii=False)
    if path in locations:
        start, end = locations[path]
        if _json(text[start:end]) == value:
            return text
        return text[:start] + encoded + text[end:]
    parent = path[:-1]
    if parent not in locations:
        raise ValueError(f"Missing JSON object: {'.'.join(map(str, parent))}")
    start, end = locations[parent]
    if not isinstance(_json(text[start:end]), dict):
        raise ValueError(f"Expected a JSON object: {'.'.join(map(str, parent))}")
    children = [span for key, span in locations.items() if key[:-1] == parent and len(key) == len(path)]
    property_text = json.dumps(path[-1], ensure_ascii=False) + ": " + encoded
    if "\n" not in text[start:end]:
        insertion = (", " if children else "") + property_text
        pos = max(span[1] for span in children) if children else start + 1
    else:
        line_start = text.rfind("\n", 0, start) + 1
        parent_indent = re.match(r"[ \t]*", text[line_start:start]).group(0)
        child_indent = parent_indent + "  "
        if children:
            first = min(span[0] for span in children)
            child_line = text.rfind("\n", start, first) + 1
            child_indent = re.match(r"[ \t]*", text[child_line:first]).group(0)
        pos = max(span[1] for span in children) if children else start + 1
        insertion = ("," if children else "") + _newline(text) + child_indent + property_text
    return text[:pos] + insertion + text[pos:]
