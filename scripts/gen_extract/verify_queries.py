#!/usr/bin/env python3
"""Check the reconstructed query contract without connecting to a database."""

import argparse
import json
import re
import sys
from pathlib import Path


ROOT = Path(__file__).resolve().parent
REQUIRED = {
    "DOBJ": True,
    "DASC": True,
    "DNAME": True,
    "DTXT": True,
    "DMDL": False,
    "SOBJ": False,
    "SASC": False,
    "SPRP": False,
}
OPTIONAL = {"DESC_ATTRIBUTE", "DESC_ENTITY"}
SCHEMAS = {"oracle": "ENCY", "sqlserver": "REPLACE_WITH_VERIFIED_SCHEMA"}
NAME = re.compile(r"[A-Z][A-Z0-9_]*\Z")


def fail(message):
    raise ValueError(message)


def unique_json_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            fail(f"duplicate JSON key: {key}")
        result[key] = value
    return result


def load_contract(path=ROOT / "contract.json"):
    contract = json.loads(path.read_text(encoding="utf-8-sig"), object_pairs_hook=unique_json_object)
    if not isinstance(contract, dict) or set(contract) != set(REQUIRED) | OPTIONAL:
        fail("contract must contain exactly the eight loaded and two optional tables")
    for table, entry in contract.items():
        if not isinstance(entry, dict) or set(entry) != {"load", "columns"}:
            fail(f"{table}: expected only load and columns")
        expected_load = (
            {"file": f"{table}.csv.gz", "per_encyclopedia": REQUIRED[table]}
            if table in REQUIRED else None
        )
        if entry["load"] != expected_load or (
            table in REQUIRED and type(entry["load"].get("per_encyclopedia")) is not bool
        ):
            fail(f"{table}: invalid load status, filename or per-encyclopedia flag")
        columns = entry["columns"]
        if (
            not isinstance(columns, list)
            or not columns
            or any(not isinstance(col, str) or not NAME.fullmatch(col) for col in columns)
            or len(columns) != len(set(columns))
        ):
            fail(f"{table}: columns must be distinct uppercase identifiers")
    return contract


def parse_select(sql, dialect):
    """Accept only the small, read-only SQL grammar used by these query files."""
    identifiers = {
        "oracle": r'"[A-Z][A-Z0-9_]*"',
        "sqlserver": r"\[[A-Z][A-Z0-9_]*\]",
    }
    if dialect not in identifiers:
        fail(f"unknown dialect: {dialect}")
    ident = identifiers[dialect]
    pattern = (
        rf"\s*SELECT\s+(?P<columns>{ident}(?:\s*,\s*{ident})*)"
        rf"\s+FROM\s+(?P<schema>{ident})\s*\.\s*(?P<table>{ident})\s*;\s*"
    )
    match = re.fullmatch(pattern, sql)
    if not match:
        fail(f"{dialect}: expected one SELECT of quoted identifiers from schema.table;")
    columns = [part.strip()[1:-1] for part in match["columns"].split(",")]
    return match["schema"][1:-1], match["table"][1:-1], columns


def compare_columns(label, actual, expected):
    if actual == expected:
        return
    for index, (found, wanted) in enumerate(zip(actual, expected), start=1):
        if found != wanted:
            fail(f"{label}: column {index} is {found}, expected {wanted}")
    fail(f"{label}: has {len(actual)} columns, expected {len(expected)}")


def query_path(root, dialect, table, entry):
    folder = root / dialect
    if entry["load"] is None:
        folder /= "optional"
    return folder / f"{table}.sql"


def validate_query(sql, dialect, table, expected_columns):
    schema, found_table, columns = parse_select(sql, dialect)
    if schema != SCHEMAS[dialect] or found_table != table:
        fail(f"{dialect}/{table}: expected {SCHEMAS[dialect]}.{table}, got {schema}.{found_table}")
    compare_columns(f"{dialect}/{table}", columns, expected_columns)


def validate_queries(contract, root=ROOT):
    for dialect in SCHEMAS:
        expected_paths = {
            query_path(root, dialect, table, entry)
            for table, entry in contract.items()
        }
        actual_paths = set((root / dialect).rglob("*.sql"))
        if actual_paths != expected_paths:
            missing = sorted(str(path.relative_to(root)) for path in expected_paths - actual_paths)
            extra = sorted(str(path.relative_to(root)) for path in actual_paths - expected_paths)
            fail(f"{dialect}: missing files {missing}; unexpected files {extra}")
        for table, entry in contract.items():
            path = query_path(root, dialect, table, entry)
            validate_query(path.read_text(encoding="utf-8-sig"), dialect, table, entry["columns"])


def parse_manifest(text):
    """Read the specific indentation-based shape of the supplied source YAML."""
    table_sections = list(re.finditer(r"(?m)^    tables:[ \t]*(?:#.*)?$", text))
    if len(table_sections) != 1:
        fail("manifest: expected exactly one four-space tables section")
    section = text[table_sections[0].end():]
    table_re = re.compile(r"(?m)^      - name:[ \t]*([A-Za-z][A-Za-z0-9_]*)[ \t]*(?:#.*)?$")
    matches = list(table_re.finditer(section))
    if not matches:
        fail("manifest: no table definitions found")
    raw_table_items = re.findall(r"(?m)^      -[ \t]*name[ \t]*:[^\n]*$", section)
    if len(raw_table_items) != len(matches):
        fail("manifest: unsupported table name syntax")
    tables = {}
    for index, match in enumerate(matches):
        table = match.group(1).upper()
        if table in tables:
            fail(f"manifest: duplicate table {table}")
        end = matches[index + 1].start() if index + 1 < len(matches) else len(section)
        body = section[match.end():end]
        column_headers = list(re.finditer(r"(?m)^        columns:[ \t]*(?:#.*)?$", body))
        if len(column_headers) != 1:
            fail(f"manifest/{table}: expected one columns section")
        column_section = body[column_headers[0].end():]
        column_items = list(re.finditer(r"(?m)^([ \t]*)-[ \t]*name[ \t]*:([^\n]*)$", column_section))
        columns = []
        for item in column_items:
            value = re.fullmatch(r"[ \t]*([A-Za-z][A-Za-z0-9_]*)[ \t]*(?:#.*)?", item.group(2))
            if item.group(1) != " " * 10 or not value:
                fail(f"manifest/{table}: unsupported column syntax")
            columns.append(value.group(1).upper())
        if not columns or len(columns) != len(set(columns)):
            fail(f"manifest/{table}: missing or duplicate columns")

        load_lines = re.findall(r"(?m)^            load[ \t]*:[^\n]*$", body)
        if len(load_lines) > 1:
            fail(f"manifest/{table}: duplicate load config")
        load = None
        if load_lines:
            if not re.fullmatch(r"            load:[ \t]*(?:#.*)?", load_lines[0]):
                fail(f"manifest/{table}: unsupported load config syntax")
            file_lines = re.findall(r"(?m)^              file[ \t]*:[^\n]*$", body)
            flag_lines = re.findall(r"(?m)^              per_encyclopedia[ \t]*:[^\n]*$", body)
            if len(file_lines) != 1 or len(flag_lines) != 1:
                fail(f"manifest/{table}: expected one filename and per-encyclopedia flag")
            file_match = re.fullmatch(r"              file:[ \t]*([A-Za-z0-9_.-]+)[ \t]*(?:#.*)?", file_lines[0])
            flag_match = re.fullmatch(r"              per_encyclopedia:[ \t]*(true|false)[ \t]*(?:#.*)?", flag_lines[0])
            if not file_match or not flag_match:
                fail(f"manifest/{table}: unsupported filename or per-encyclopedia syntax")
            load = {"file": file_match.group(1), "per_encyclopedia": flag_match.group(1) == "true"}
        tables[table] = {"load": load, "columns": columns}
    return tables


def split_ddl_definitions(text, start):
    """Split a CREATE TABLE body, respecting nested types and quoted literals."""
    definitions = []
    depth = 1
    quote = None
    begin = start + 1
    i = begin
    while i < len(text):
        char = text[i]
        if quote:
            if char == quote:
                if i + 1 < len(text) and text[i + 1] == quote:
                    i += 2
                    continue
                quote = None
        elif char in ("'", '"'):
            quote = char
        elif char == "(":
            depth += 1
        elif char == ")":
            depth -= 1
            if depth == 0:
                definitions.append(text[begin:i].strip())
                return definitions
        elif char == "," and depth == 1:
            definitions.append(text[begin:i].strip())
            begin = i + 1
        i += 1
    fail("DDL: unterminated CREATE TABLE definition")


def parse_oracle_ddl(text):
    table_re = re.compile(
        r'(?im)^[ \t]*CREATE\s+TABLE\s+"([^"]+)"\s*\.\s*"([^"]+)"\s*\('
    )
    tables = {}
    for match in table_re.finditer(text):
        schema, table = match.group(1).upper(), match.group(2).upper()
        if schema != "ENCY":
            continue
        if table in tables:
            fail(f"DDL: duplicate ENCY.{table} definition")
        columns = []
        for definition in split_ddl_definitions(text, match.end() - 1):
            column = re.match(r'^"([A-Za-z][A-Za-z0-9_]*)"\s+[A-Za-z][A-Za-z0-9_]*\b', definition)
            if not column:
                fail(f"DDL/{table}: unsupported column definition")
            columns.append(column.group(1).upper())
        if not columns or len(columns) != len(set(columns)):
            fail(f"DDL/{table}: missing or duplicate columns")
        tables[table] = columns
    if not tables:
        fail("DDL: no ENCY tables found")
    return tables


def validate_evidence(contract, manifest, ddl, root=ROOT):
    if set(manifest) != set(contract):
        fail(f"manifest tables differ: expected {sorted(contract)}, got {sorted(manifest)}")
    for table, entry in contract.items():
        source = manifest[table]
        if source["load"] != entry["load"]:
            fail(f"manifest/{table}: load filename, status or per-encyclopedia flag differs")
        compare_columns(f"manifest/{table}", source["columns"], entry["columns"])
        if table not in ddl:
            fail(f"DDL: ENCY.{table} is missing")
        compare_columns(f"DDL/{table}", ddl[table], source["columns"])
    validate_queries(manifest, root)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--manifest", type=Path, help="path to _gen__sources.yml")
    parser.add_argument("--oracle-ddl", type=Path, help="path to Oracle_DDL.sql")
    args = parser.parse_args(argv)
    if bool(args.manifest) != bool(args.oracle_ddl):
        parser.error("--manifest and --oracle-ddl must be supplied together")

    contract = load_contract()
    validate_queries(contract)
    if args.manifest:
        manifest = parse_manifest(args.manifest.read_text(encoding="utf-8-sig"))
        ddl = parse_oracle_ddl(args.oracle_ddl.read_text(encoding="utf-8-sig"))
        validate_evidence(contract, manifest, ddl)
        evidence = "manifest and Oracle DDL"
    else:
        evidence = "checked-in contract snapshot only"
    for table, entry in contract.items():
        scope = "optional" if entry["load"] is None else (
            "per-encyclopedia" if entry["load"]["per_encyclopedia"] else "shared"
        )
        print(f"{table}: {len(entry['columns'])} columns, {scope}")
    print(f"PASS: 20 read-only query templates checked against {evidence}")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (OSError, ValueError) as exc:
        print(f"FAIL: {exc}", file=sys.stderr)
        sys.exit(1)
