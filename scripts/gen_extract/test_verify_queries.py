import copy
import contextlib
import csv
import gzip
import io
import json
import re
import sys
import unittest
from unittest import mock

import verify_queries as verify


MANIFEST = """\
sources:
  - name: gen_raw
    tables:
      - name: dobj
        config:
          meta:
            load:
              file: DOBJ.csv.gz
              per_encyclopedia: true
        columns:  # file order
          - name: obj_model_id
            data_type: NUMBER(10,0)
          - name: obj_id
            data_type: NUMBER(10,0)
      - name: desc_attribute
        config:
          meta:
            natural_key: [model_id]
        columns:
          - name: model_id
            data_type: NUMBER(10,0)
          - name: attr_desc
            data_type: VARCHAR
"""

DDL = """\
CREATE TABLE "OTHER"."DOBJ" ("IGNORED" NUMBER);
CREATE TABLE "ENCY"."DOBJ" (
  "OBJ_MODEL_ID" NUMBER(10, 0) DEFAULT 0,
  "OBJ_ID" NUMBER(10, 0),
  "NOTES" CHAR(32) DEFAULT 'comma,''quote'''
) SEGMENT CREATION IMMEDIATE;
CREATE TABLE "ENCY"."DESC_ATTRIBUTE" (
  "MODEL_ID" NUMBER(10, 0),
  "ATTR_DESC" CLOB
);
"""


class QueryContractTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.contract = verify.load_contract()
        cls.oracle = (verify.ROOT / "oracle" / "DASC.sql").read_text(encoding="utf-8")
        cls.sqlserver = (verify.ROOT / "sqlserver" / "DASC.sql").read_text(encoding="utf-8")

    def test_all_query_files_match_snapshot(self):
        verify.validate_queries(self.contract)

    def test_table_scope_and_column_counts(self):
        counts = {
            "DOBJ": 75, "DASC": 11, "DNAME": 18, "DTXT": 9, "DMDL": 19,
            "SOBJ": 9, "SASC": 14, "SPRP": 11, "DESC_ATTRIBUTE": 6, "DESC_ENTITY": 4,
        }
        self.assertEqual({name: len(entry["columns"]) for name, entry in self.contract.items()}, counts)
        self.assertEqual({name for name, entry in self.contract.items() if entry["load"] is None}, verify.OPTIONAL)
        self.assertEqual(
            {name for name, entry in self.contract.items() if entry["load"] and entry["load"]["per_encyclopedia"]},
            {"DOBJ", "DASC", "DNAME", "DTXT"},
        )

    def test_rejects_non_select_expressions_filters_order_and_extra_statements(self):
        for dialect, sql in (("oracle", self.oracle), ("sqlserver", self.sqlserver)):
            first_column = '"ASSOC_MODEL_ID"' if dialect == "oracle" else "[ASSOC_MODEL_ID]"
            mutations = (
                sql.replace(first_column, "*", 1),
                sql.replace(first_column, f"MAX({first_column})", 1),
                sql.replace(";", " WHERE 1 = 1;"),
                sql.replace(";", f" ORDER BY {first_column};"),
                sql + "\nDELETE FROM anything;",
                sql.replace(";", ""),
            )
            for mutated in mutations:
                with self.subTest(dialect=dialect, sql=mutated):
                    with self.assertRaises(ValueError):
                        verify.parse_select(mutated, dialect)

    def test_rejects_wrong_dialect_schema_table_and_column_order(self):
        columns = self.contract["DASC"]["columns"]
        examples = (
            (self.oracle, "sqlserver"),
            (self.oracle.replace('"ENCY"', '"OTHER"'), "oracle"),
            (self.oracle.replace('"DASC"', '"DOBJ"'), "oracle"),
            (self.oracle.replace('"ASSOC_MODEL_ID",\n    "ASSOC_FROM_OBJ_ID"',
                                 '"ASSOC_FROM_OBJ_ID",\n    "ASSOC_MODEL_ID"'), "oracle"),
            (self.sqlserver.replace("[REPLACE_WITH_VERIFIED_SCHEMA]", "[DBO]"), "sqlserver"),
            (self.sqlserver.replace("[ASSOC_USER]", "[UNKNOWN]"), "sqlserver"),
        )
        for sql, dialect in examples:
            with self.subTest(dialect=dialect, sql=sql):
                with self.assertRaises(ValueError):
                    verify.validate_query(sql, dialect, "DASC", columns)

    def test_rejects_missing_or_additional_columns(self):
        expected = self.contract["DASC"]["columns"]
        with self.assertRaisesRegex(ValueError, "10 columns, expected 11"):
            verify.compare_columns("DASC", expected[:-1], expected)
        with self.assertRaisesRegex(ValueError, "12 columns, expected 11"):
            verify.compare_columns("DASC", expected + ["EXTRA"], expected)

    def test_rejects_duplicate_json_keys(self):
        with self.assertRaisesRegex(ValueError, "duplicate JSON key"):
            verify.unique_json_object([("DOBJ", 1), ("DOBJ", 2)])


class EvidenceParserTests(unittest.TestCase):
    def test_manifest_load_config_columns_and_optional_table(self):
        tables = verify.parse_manifest(MANIFEST)
        self.assertEqual(tables["DOBJ"], {
            "load": {"file": "DOBJ.csv.gz", "per_encyclopedia": True},
            "columns": ["OBJ_MODEL_ID", "OBJ_ID"],
        })
        self.assertEqual(tables["DESC_ATTRIBUTE"], {
            "load": None,
            "columns": ["MODEL_ID", "ATTR_DESC"],
        })

    def test_manifest_rejects_incomplete_load_duplicate_and_unsupported_column(self):
        mutations = (
            MANIFEST.replace("              per_encyclopedia: true\n", ""),
            MANIFEST.replace("              file: DOBJ.csv.gz\n",
                             "              file: DOBJ.csv.gz\n              file: 'OTHER.csv.gz'\n"),
            MANIFEST.replace("      - name: desc_attribute", "      - name: dobj"),
            MANIFEST.replace("- name: obj_id", "- name: 'obj_id'"),
            MANIFEST.replace("    tables:", "    renamed_tables:"),
            MANIFEST + "\n      - name: 'new_table'\n        columns:\n          - name: x\n",
        )
        for text in mutations:
            with self.subTest(manifest=text):
                with self.assertRaises(ValueError):
                    verify.parse_manifest(text)

    def test_ddl_columns_ignore_type_commas_and_quoted_literal_commas(self):
        tables = verify.parse_oracle_ddl(DDL)
        self.assertEqual(tables["DOBJ"], ["OBJ_MODEL_ID", "OBJ_ID", "NOTES"])
        self.assertEqual(tables["DESC_ATTRIBUTE"], ["MODEL_ID", "ATTR_DESC"])
        self.assertNotIn("IGNORED", tables["DOBJ"])

    def test_ddl_rejects_duplicates_and_unterminated_table(self):
        with self.assertRaisesRegex(ValueError, "duplicate ENCY.DOBJ"):
            verify.parse_oracle_ddl(DDL + '\nCREATE TABLE "ENCY"."DOBJ" ("X" NUMBER);')
        with self.assertRaisesRegex(ValueError, "unterminated"):
            verify.parse_oracle_ddl('CREATE TABLE "ENCY"."DOBJ" ("X" NUMBER(10, 0)')

    def test_compares_sql_manifest_and_ddl_and_rejects_drift(self):
        contract = verify.load_contract()
        manifest = copy.deepcopy(contract)
        ddl = {name: entry["columns"][:] for name, entry in contract.items()}
        verify.validate_evidence(contract, manifest, ddl)

        bad_ddl = copy.deepcopy(ddl)
        bad_ddl["DTXT"][0], bad_ddl["DTXT"][1] = bad_ddl["DTXT"][1], bad_ddl["DTXT"][0]
        with self.assertRaisesRegex(ValueError, "DDL/DTXT: column 1"):
            verify.validate_evidence(contract, manifest, bad_ddl)

        bad_manifest = copy.deepcopy(manifest)
        bad_manifest["DOBJ"]["load"]["per_encyclopedia"] = False
        with self.assertRaisesRegex(ValueError, "manifest/DOBJ: load"):
            verify.validate_evidence(contract, bad_manifest, ddl)

        bad_optional = copy.deepcopy(manifest)
        bad_optional["DESC_ENTITY"]["load"] = {"file": "DESC_ENTITY.csv.gz", "per_encyclopedia": False}
        with self.assertRaisesRegex(ValueError, "manifest/DESC_ENTITY: load"):
            verify.validate_evidence(contract, bad_optional, ddl)


class DocumentedCsvWriterTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        readme = (verify.ROOT / "README.md").read_text(encoding="utf-8")
        code = re.search(r"(?ms)^```python\n(.*?)^```$", readme)
        if not code:
            raise AssertionError("documented Python CSV writer not found")
        namespace = {}
        exec(compile(code.group(1), "documented_csv_writer", "exec"), namespace)
        cls.write_csv_gz = staticmethod(namespace["write_csv_gz"])

    def test_round_trips_synthetic_multiline_quoted_and_large_values(self):
        text = 'Comma, quote " and CRLF\r\nsecond line; backslash \\N; Ω'
        long_text = "long text " * 20000

        class Cursor:
            description = [("TEXT_VALUE",), ("LONG_VALUE",)]

            def __iter__(self):
                return iter([(text, long_text)])

        compressed = io.BytesIO()

        def fake_open(path, mode, encoding, newline):
            self.assertEqual((path, mode, encoding, newline), ("unused.csv.gz", "xt", "utf-8", ""))
            return io.TextIOWrapper(
                gzip.GzipFile(fileobj=compressed, mode="wb"), encoding=encoding, newline=newline
            )

        with mock.patch.object(gzip, "open", side_effect=fake_open):
            self.write_csv_gz(Cursor(), "unused.csv.gz", ["TEXT_VALUE", "LONG_VALUE"], lambda name, value: value)
        compressed.seek(0)
        with gzip.GzipFile(fileobj=compressed, mode="rb") as stream:
            decompressed = stream.read().decode("utf-8")
        previous_limit = csv.field_size_limit()
        try:
            csv.field_size_limit(1000000)
            rows = list(csv.reader(io.StringIO(decompressed, newline=""), strict=True))
        finally:
            csv.field_size_limit(previous_limit)
        self.assertEqual(rows, [["TEXT_VALUE", "LONG_VALUE"], [text, long_text]])

    def test_rejects_bad_header_before_opening_output(self):
        class Cursor:
            description = [("WRONG",)]

        with mock.patch.object(gzip, "open") as output:
            with self.assertRaisesRegex(ValueError, "header differs"):
                self.write_csv_gz(Cursor(), "unused.csv.gz", ["EXPECTED"], lambda name, value: value)
            output.assert_not_called()

    def test_requires_encoder_to_handle_null_explicitly(self):
        class Cursor:
            description = [("VALUE",)]

            def __iter__(self):
                return iter([(None,)])

        compressed = io.BytesIO()
        output = io.TextIOWrapper(gzip.GzipFile(fileobj=compressed, mode="wb"), encoding="utf-8", newline="")
        with mock.patch.object(gzip, "open", return_value=output):
            with self.assertRaisesRegex(TypeError, "including for NULL"):
                self.write_csv_gz(Cursor(), "unused.csv.gz", ["VALUE"], lambda name, value: value)

    def test_documented_header_check_rejects_reordering(self):
        readme = (verify.ROOT / "README.md").read_text(encoding="utf-8")
        snippets = re.findall(r'(?m)^python -c "([^"]+)" ', readme)
        self.assertEqual(len(snippets), 3)
        for snippet in snippets:
            compile(snippet, "documented_command", "exec")
        check_header = compile(snippets[-1], "documented_header_check", "exec")
        columns = verify.load_contract()["DTXT"]["columns"]
        contract = json.dumps({"DTXT": {"columns": columns}})
        output = io.StringIO()
        for header, should_pass in ((columns, True), (columns[::-1], False)):
            with self.subTest(should_pass=should_pass), \
                    mock.patch("builtins.open", return_value=io.StringIO(contract)), \
                    mock.patch.object(gzip, "open", return_value=io.StringIO(",".join(header) + "\n")), \
                    mock.patch.object(sys, "argv", ["-c", "unused.csv.gz", "DTXT"]), \
                    contextlib.redirect_stdout(output):
                if should_pass:
                    exec(check_header, {})
                else:
                    with self.assertRaisesRegex(SystemExit, "wrong header"):
                        exec(check_header, {})
        self.assertIn("header OK", output.getvalue())


if __name__ == "__main__":
    unittest.main()
