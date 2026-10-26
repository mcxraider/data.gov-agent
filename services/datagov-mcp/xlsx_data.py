"""Single-sheet XLSX tables normalized to string-valued Parquet."""
from datetime import date, datetime, time, timedelta
import json
from zipfile import BadZipFile
from xml.etree.ElementTree import ParseError

from openpyxl import load_workbook
from openpyxl.utils.exceptions import InvalidFileException
import pyarrow as pa
import pyarrow.parquet as pq

from dataset_errors import DatasetError


def invalid(message):
    raise DatasetError('INVALID_XLSX', message)


def _value(cell):
    if cell.data_type in ('f', 'e'):
        invalid('Formula and Excel error cells are unsupported')
    value = cell.value
    if value is None:
        return None
    if isinstance(value, (datetime, date, time)):
        return value.isoformat()
    if isinstance(value, timedelta):
        invalid('Excel duration cells are unsupported; publish durations as numeric or text values')
    if isinstance(value, str):
        return value
    return json.dumps(value, allow_nan=False, separators=(',', ':'))


def convert(source, destination):
    book = None
    try:
        # Explicit binary handle: temporary downloads need not have an .xlsx suffix.
        with open(source, 'rb') as stream:
            book = load_workbook(stream, read_only=True, data_only=False, keep_links=False)
            if len(book.sheetnames) != 1 or len(book.worksheets) != 1:
                raise DatasetError('UNSUPPORTED_WORKBOOK',
                                   f'Expected exactly one worksheet; found {len(book.sheetnames)} sheets: {book.sheetnames}')
            sheet = book.worksheets[0]
            # Producers sometimes publish incorrect worksheet dimensions.
            sheet.reset_dimensions()
            rows = sheet.iter_rows()
            header = list(next(rows, []))
            while header and header[-1].value is None:
                header.pop()
            names = [_value(cell) for cell in header]
            if not names or any(not isinstance(cell.value, str) or not cell.value.strip() for cell in header):
                invalid('Row 1 must contain nonempty string column names')
            if len({name.lower() for name in names}) != len(names):
                invalid('Column names must be unique case-insensitively')
            schema = pa.schema([(name, pa.string()) for name in names], metadata={
                b'format': b'XLSX', b'representation': b'xlsx-v1', b'sheet': sheet.title.encode('utf-8')})
            with pq.ParquetWriter(destination, schema) as writer:
                batch, size = [], 0
                for cells in rows:
                    values = [_value(cell) for cell in cells]
                    if any(value is not None for value in values[len(names):]):
                        invalid('Populated data cells extend beyond the row-1 header')
                    if all(value is None for value in values):
                        continue
                    values = values[:len(names)]
                    values += [None] * (len(names) - len(values))
                    batch.append(dict(zip(names, values)))
                    size += sum(len(value.encode('utf-8')) for value in values if value is not None)
                    if len(batch) >= 1000 or size >= 8 * 1024 * 1024:
                        writer.write_table(pa.Table.from_pylist(batch, schema=schema))
                        batch, size = [], 0
                if batch:
                    writer.write_table(pa.Table.from_pylist(batch, schema=schema))
    except (BadZipFile, InvalidFileException, ParseError, KeyError, ValueError, TypeError, EOFError) as exc:
        if isinstance(exc, DatasetError):
            raise
        raise DatasetError('INVALID_XLSX', 'Invalid or corrupt XLSX workbook') from exc
    finally:
        if book is not None:
            book.close()
