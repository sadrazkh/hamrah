"""Audit the migration declarations against checked-in Room schema exports."""

from copy import deepcopy
import json
from pathlib import Path
import re
import unittest


ROOT = Path(__file__).resolve().parents[1]
ROOM = ROOT / "android/app/schemas/hamrah.storage.GuestDb"
SOURCE = ROOT / "android/app/src/main/kotlin/hamrah/storage/GuestDb.kt"


def tables(schema):
    return {entity["tableName"]: entity for entity in schema["entities"]}


def columns(entity):
    return {column["columnName"]: column for column in entity["fields"]}


def audit(source, schemas):
    version = re.search(r"\bversion\s*=\s*(\d+)\s*,\s*exportSchema\s*=\s*true", source)
    if not version:
        raise ValueError("missing declared version")
    latest = int(version[1])
    if set(schemas) != set(range(1, latest + 1)):
        raise ValueError("exports must be contiguous through the declared version")
    if any(schema["version"] != number for number, schema in schemas.items()):
        raise ValueError("export version does not match filename")

    required_edges = {(number, number + 1) for number in range(1, latest)}
    declared_edges = [
        (int(start), int(end))
        for start, end in re.findall(r"\bAutoMigration\(from\s*=\s*(\d+),\s*to\s*=\s*(\d+)\)", source)
    ]
    if len(declared_edges) != len(required_edges) or set(declared_edges) != required_edges:
        raise ValueError("declared migration edges do not match exported versions")

    for before, after in sorted(required_edges):
        old_tables = tables(schemas[before])
        new_tables = tables(schemas[after])
        for table, old in old_tables.items():
            if table not in new_tables:
                raise ValueError(f"{before}->{after} removed table {table}")
            new = new_tables[table]
            if old["primaryKey"] != new["primaryKey"]:
                raise ValueError(f"{before}->{after} changed primary key for {table}")

            old_columns, new_columns = columns(old), columns(new)
            for name, column in old_columns.items():
                if name not in new_columns:
                    raise ValueError(f"{before}->{after} removed column {table}.{name}")
                if column["affinity"] != new_columns[name]["affinity"]:
                    raise ValueError(f"{before}->{after} changed affinity for {table}.{name}")

            for name in new_columns.keys() - old_columns.keys():
                added = new_columns[name]
                default = added.get("defaultValue")
                if added["notNull"] and (
                    not isinstance(default, str) or default.strip().upper() in {"", "NULL"}
                ):
                    raise ValueError(f"{before}->{after} missing default for {table}.{name}")
                if (table, name) == ("due_slot", "cancelled") and default != "0":
                    raise ValueError("due_slot.cancelled must default to 0")


class GuestSchemaChainTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.source = SOURCE.read_text(encoding="utf-8")
        cls.schemas = {
            int(path.stem): json.loads(path.read_text(encoding="utf-8"))["database"]
            for path in ROOM.glob("*.json")
        }

    def test_checked_in_exports_match_declarations(self):
        audit(self.source, self.schemas)

    def test_missing_migration_edge_fails(self):
        source = self.source.replace("androidx.room.AutoMigration(from = 5, to = 6)", "")
        with self.assertRaisesRegex(ValueError, "declared migration edges"):
            audit(source, self.schemas)

    def test_missing_export_fails(self):
        without_v2 = {key: value for key, value in self.schemas.items() if key != 2}
        with self.assertRaisesRegex(ValueError, "contiguous"):
            audit(self.source, without_v2)

    def test_changed_primary_key_fails(self):
        schemas = deepcopy(self.schemas)
        tables(schemas[6])["due_slot"]["primaryKey"]["columnNames"].append("cancelled")
        with self.assertRaisesRegex(ValueError, "changed primary key"):
            audit(self.source, schemas)

    def test_changed_affinity_fails(self):
        schemas = deepcopy(self.schemas)
        columns(tables(schemas[6])["due_slot"])["cancelled"]["affinity"] = "TEXT"
        with self.assertRaisesRegex(ValueError, "changed affinity"):
            audit(self.source, schemas)

    def test_required_added_column_without_default_fails(self):
        schemas = deepcopy(self.schemas)
        columns(tables(schemas[5])["due_slot"])["cancelled"].pop("defaultValue")
        with self.assertRaisesRegex(ValueError, "missing default"):
            audit(self.source, schemas)
