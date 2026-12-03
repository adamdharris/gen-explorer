# Reconstructed GEN encyclopedia extracts

These are **reconstructions**, not the original exporter SQL. Each file is one
unfiltered, unordered, read-only `SELECT` with explicit columns. Oracle uses the
historical `ENCY` schema. The SQL Server files are templates: their schema,
object names, columns, types, and relationship to the historical sandpit have
**not** been verified. No SQL Server database is named in the scripts.

The columns and order come from the local dbt `_gen__sources.yml` source
definitions, which say they were copied from the original Snowflake load
macros. They agree with the historical Oracle DDL. This establishes a
projection, **not** the original row selection, serialization, snapshot, or
bit-for-bit export. The original exporter, filters, encoding, quoting,
date formatting, compression and snapshot behavior remain unknown; a
`.csv.gz` load filename alone does not establish how the original export was
produced. No queries were run to build these files.

## What to run and where the files belong

Select one table's file under `oracle\` or `sqlserver\`. The current manifest
has eight `config.meta.load` entries:

| Table | Columns | Expected file | Handling in the current load manifest |
|---|---:|---|---|
| DOBJ | 75 | `DOBJ.csv.gz` | Per encyclopedia |
| DASC | 11 | `DASC.csv.gz` | Per encyclopedia |
| DNAME | 18 | `DNAME.csv.gz` | Per encyclopedia |
| DTXT | 9 | `DTXT.csv.gz` | Per encyclopedia |
| DMDL | 19 | `DMDL.csv.gz` | Shared |
| SOBJ | 9 | `SOBJ.csv.gz` | Shared |
| SASC | 14 | `SASC.csv.gz` | Shared |
| SPRP | 11 | `SPRP.csv.gz` | Shared |

For example, the loader expects the four per-encyclopedia files under each
configured encyclopedia folder, such as `ModelA\DOBJ.csv.gz` and
`ModelB\DOBJ.csv.gz`; the four shared files are at the load root. These
are **output locations**, not evidence of a predicate. They do not establish
whether encyclopedias live in different databases, schemas, tables, or rows of
one table, nor which source supplies a shared file. Do not copy one extract into
different encyclopedia folders merely to fill the layout. Get the source owner
to confirm the correct source and complete row set for each file; if a filter
or partition is needed, obtain and validate the actual rule before proceeding.
The supplied queries intentionally have no filter.

### Optional description tables

`oracle\optional\` and `sqlserver\optional\` separately contain
`DESC_ATTRIBUTE` (6 columns) and `DESC_ENTITY` (4). The newer YAML defines
their columns but has **no load entry** for either, so they are not required
or loaded by the current eight-file configuration. Historical stage SQL
references `DESC_ATTRIBUTE.csv.gz` and `DESC_ENTITY.csv.gz`, and the local
D-013 layout describes them at the shared root; D-028 and the newer YAML say
the files do not exist yet. This is conflicting evidence, not proof either
way. Their historical/current file existence, location and load requirements
need confirmation; do not add them to the eight-file delivery on this evidence.

## Select the source and execute one query

First obtain authorization and identify the correct server, database,
environment and encyclopedia with its owner. Use a least-privilege,
read-only account, and do not put credentials in the SQL or repository. A
full-table read can be large and expensive; agree on the source, capacity,
extraction window, retention, access controls and consistency approach before
running anything.

1. **Historical Oracle:** connect a suitable Oracle client to the confirmed
   historical database, and use its object browser to verify that `ENCY`
   contains the requested table and columns. Open, for example,
   `scripts\gen_extract\oracle\DOBJ.sql` in the SQL worksheet. When authorized
   to run it interactively, execute that one statement (in SQL Developer,
   **Run Statement**, normally F9). Repeat with the other files only when each
   source and output has been confirmed.
2. **Active SQL Server:** in an authorized SQL Server client, choose the
   confirmed database in the connection/database selector. In Object
   Explorer, inspect that database's Tables, Views or Synonyms and their
   columns. With the source owner, establish the object, schema, column names,
   types, case sensitivity, encyclopedia scope and any synonym/view semantics
   for **each** file; the template's names are assumptions to check, not an
   asserted mapping. If the names or row scope cannot be established, stop.
3. Open, for example, `scripts\gen_extract\sqlserver\DOBJ.sql` in a query
   window and replace `[REPLACE_WITH_VERIFIED_SCHEMA]` in a working copy with
   the verified schema for that object, retaining brackets and doubling any
   `]` inside its name. For example, `[<verified-schema>]` is a placeholder,
   **not** a proposed schema. If verified source names/case differ, adapt the
   working copy using the approved mapping and explicit output aliases so the
   manifest's header and column order remain unchanged. Do not guess.
4. Execute only the selected statement, using the client's run command (in
   SSMS, F5). For an export, have the CSV-capable client execute the statement
   under the agreed snapshot instead of first running it in a result grid;
   some database drivers require the final statement semicolon to be removed.
   The checker below validates the **checked-in templates**, not a modified
   working copy or the live database. Recheck any adaptation independently.

The queries do not `CAST`, trim, change dates, impose ordering, or select a
model. They return every row visible through the chosen object. In particular,
using the same unfiltered object for multiple encyclopedia outputs is not
justified unless the owner confirms the source itself separates them.

## Long text, dates, and a consistent view

The historical `ENCY.DTXT.TEXT_VALUE` is Oracle **LONG**, and the optional
`DESC_ATTRIBUTE.ATTR_DESC` and `DESC_ENTITY.ENT_DESC` are **CLOBs**. Use a
driver and CSV writer that retrieve the entire value, including commas,
quotes, CR/LF and embedded newlines. Check its LONG/LOB and maximum field
settings against representative long values; default client width, grid,
fetch or LOB settings can truncate data. Preserve spaces, including
potentially meaningful fixed-width `CHAR` padding.

The historical `*_DATE` and `*_TIME` columns in these tables are Oracle
**DATE** values, which contain both date and time to seconds. Default client
locale, display width or date formatting can discard or alter those
components. Leave them unchanged in SQL and agree on serialization and
consumer parsing before export. Oracle DATE has no time zone; SQL Server
types and their precision have not been established. Do not infer the
original date or time format from these scripts.

Separately executed statements, or statements on separate connections or
databases, can observe different database states. With the DBA, choose a
supported consistent snapshot/read-only transaction or coordinated source
snapshot, verify that it covers **all** relevant tables and sources, and
account for duration and undo/version-store impact. A transaction confined to
one database does not establish a cross-database snapshot. The scripts do not
set isolation or claim the historical snapshot behavior. There is no stable
row order or byte-for-byte repeatability.

Free text may contain personal or sensitive information; several columns hold
staff user IDs. Keep extracts only in approved, access-controlled storage,
avoid printing row values or credentials in logs, and follow the agreed
retention and disposal process. This repository is not an output location.

## CSV, header and gzip

There are two **reader** descriptions, neither proof of the old writer:

* The historical `STAGE_GEN_S3.sql` defines `CSV_PARSE_HEADER` with
  `PARSE_HEADER = true`, optional double-quote enclosure, `ESCAPE = NONE`,
  `NULL_IF = ('""', '')` and `REPLACE_INVALID_CHARACTERS = true`. Replacement
  of invalid characters is itself potentially lossy.
* The proposed Terraform GEN reader defaults specify GZIP, UTF-8, optional
  double quotes, multiline fields, `EMPTY_FIELD_AS_NULL = true`, and
  `NULL_IF = ['\N']` (the Terraform literal is `"\\N"`). The load format
  skips one header; a separate format parses the header, and the dbt load
  compares column names case-insensitively **and in order**. The module also
  enables column-count mismatch errors.

Confirm the **deployed** reader settings, including escape behavior, nulls,
encoding, date/time and numeric formats; configuration may have changed.
The old and proposed null rules differ. Empty strings, empty fields, SQL
NULL, quoted empty strings, and a literal `\N` can collide or be interpreted
differently. Do not assume quoting makes a sentinel safe. If the agreed reader
cannot distinguish values that must be preserved, stop and agree on a
compatible contract rather than silently changing them.

Use an actual CSV writer, not a delimiter-only command: plain `bcp -t,`,
`sqlcmd` delimited output and an SSMS result-grid save are not established as
lossless CSV exporters for this data. Configure one header row in the
manifest's order, quote fields containing delimiters, quotes or line breaks,
double embedded quote characters as required by the agreed reader, preserve
Unicode and full LONG/CLOB values, and gzip the complete CSV. A header or a
successful gzip check alone cannot establish that values were not truncated.
Use non-sensitive synthetic test values covering all of those cases, null,
empty, literal `\N`, backslashes, date/time components and large text; round
trip them through the **deployed** reader and compare values before using an
export. Resolve date/time, decimal, null and escape rules with the consumer.

For example, after an approved DB-API driver has executed **one** chosen
query on the agreed read-only connection/snapshot, this standard-library
writer streams its cursor to a new local gzip file. The caller must implement
`encode_value(column_name, value)` according to the agreed policy: fully read
LOBs, preserve LONG values and date/time precision, and either represent
null/empty/sentinel values without loss or reject them. The CSV settings
below are a **candidate to test**, not historical writer settings. It processes
one row at a time but materializes that row's values; ensure the client has
enough memory for the largest field, or use a suitable streaming exporter.

```python
import csv
import gzip

def write_csv_gz(cursor, path, expected_columns, encode_value):
    actual = [description[0].upper() for description in cursor.description]
    if actual != expected_columns:
        raise ValueError("query header differs from the expected column order")
    # "xt" refuses to overwrite an existing extract.
    with gzip.open(path, "xt", encoding="utf-8", newline="") as output:
        writer = csv.writer(output, quoting=csv.QUOTE_ALL, doublequote=True,
                            lineterminator="\r\n")
        writer.writerow(expected_columns)
        for row in cursor:
            if len(row) != len(expected_columns):
                raise ValueError("unexpected row width")
            values = [encode_value(name, value)
                      for name, value in zip(expected_columns, row)]
            if any(not isinstance(value, str) for value in values):
                raise TypeError("encode_value must return text, including for NULL")
            writer.writerow(values)
```

For example, from the repository root, load the expected `DOBJ` columns and
call the function only after creating the approved cursor and encoder:

```python
import json

with open(r"scripts\gen_extract\contract.json", encoding="utf-8") as contract_file:
    expected_columns = json.load(contract_file)["DOBJ"]["columns"]
# cursor has already executed the verified DOBJ query.
# encode_value has been implemented and tested for the agreed reader.
write_csv_gz(cursor, r"<approved local folder>\DOBJ.csv.gz", expected_columns, encode_value)
```

Replace the path placeholder. Do not use Python's default `None`-to-empty
CSV conversion as an unexamined null policy. If the operation fails,
quarantine or remove the incomplete file and do not hand it off.

If a suitable CSV writer already produced `DOBJ.csv` with the agreed header
and serialization, run this Windows command from its approved output
directory, or provide its full path. It compresses the bytes locally without
overwriting an existing `.gz`:

```powershell
python -c "import gzip,shutil,sys; f=open(sys.argv[1],'rb'); g=gzip.open(sys.argv[1]+'.gz','xb'); shutil.copyfileobj(f,g); g.close(); f.close()" "DOBJ.csv"
```

Check gzip integrity by reading the complete stream (without printing rows):

```powershell
python -c "import gzip,sys; f=gzip.open(sys.argv[1],'rb'); n=sum(map(len,iter(lambda:f.read(1048576),b''))); f.close(); print('gzip OK:',n,'bytes')" "DOBJ.csv.gz"
```

From the repository root, check the header against the snapshot, substituting
the table name and the full path of the approved output file:

```powershell
python -c "import csv,gzip,json,sys; c=json.load(open(r'scripts\gen_extract\contract.json',encoding='utf-8')); f=gzip.open(sys.argv[1],'rt',encoding='utf-8',newline=''); h=next(csv.reader(f)); f.close(); expected=c[sys.argv[2].upper()]['columns']; sys.exit('wrong header') if [v.upper() for v in h]!=expected else print('header OK')" "C:\<approved local folder>\DOBJ.csv.gz" "DOBJ"
```

These checks do not prove row completeness, correct null/date handling or
reader compatibility. Check those, the complete CSV row widths, and
row-count/source reconciliation using approved methods under the agreed
snapshot. Nothing here uploads a file.

## Offline validation

From the repository root, no database or extra packages are needed:

```powershell
python -B -m unittest discover -s scripts\gen_extract -p "test_*.py" -v
python -B scripts\gen_extract\verify_queries.py
```

The first runs focused positive and negative tests; the second checks all 20
files against `contract.json`, a checked-in snapshot of the ten source
definitions. It checks the only accepted statement shape, dialect quoting,
source table, Oracle schema/SQL Server placeholder, column sequence, and
required-versus-optional placement. To compare the snapshot and **both SQL
dialects** directly with local evidence, also run (the two paths are your own copies of the load manifest and the
Oracle DDL):

```powershell
python -B scripts\gen_extract\verify_queries.py `
  --manifest "<path>\_gen__sources.yml" `
  --oracle-ddl "<path>\Oracle_DDL.sql"
```

The stdlib-only evidence reader deliberately supports the structure of those
specific files, not arbitrary YAML or Oracle DDL. Review it if the source
format changes. These are static grammar/contract checks, not execution by
either database engine and not validation of the active schema or export
format.

## Evidence

The checks use two local files that you supply:

* a load manifest (`_gen__sources.yml`): column order, filenames, load flags and optional table definitions.
* an Oracle DDL file (`Oracle_DDL.sql`): historical `ENCY` names, order and data types.

Neither file is in this repository.
