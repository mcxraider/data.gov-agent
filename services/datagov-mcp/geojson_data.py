"""Streaming GeoJSON normalization; no HTTP or spatial operations."""
import json
import math

import ijson
import pyarrow as pa
import pyarrow.parquet as pq

RESERVED = ['__geojson_geometry', '__geojson_geometry_type', '__geojson_id']


class DatasetError(ValueError):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


def invalid(message):
    raise DatasetError('INVALID_GEOJSON', message)


def _geometry(g):
    if g is None:
        return
    if not isinstance(g, dict):
        invalid('Geometry must be an object or null')
    kind = g.get('type')
    if kind == 'GeometryCollection':
        if not isinstance(g.get('geometries'), list):
            invalid('GeometryCollection requires geometries')
        for child in g['geometries']:
            if child is None:
                invalid('GeometryCollection members must be geometry objects')
            _geometry(child)
        return
    depths = {'Point': 0, 'MultiPoint': 1, 'LineString': 1,
              'MultiLineString': 2, 'Polygon': 2, 'MultiPolygon': 3}
    if kind not in depths:
        invalid('Unknown geometry type')
    def coordinates(value, depth):
        if not isinstance(value, list):
            invalid('Geometry coordinates must be arrays')
        if depth:
            for child in value:
                coordinates(child, depth - 1)
        elif len(value) < 2 or any(type(n) not in (int, float) or not math.isfinite(n) for n in value):
            invalid('Coordinate positions require at least two finite numbers')
    coordinates(g.get('coordinates'), depths[kind])


def _features(path):
    # Consume the complete event stream, including trailing syntax, before publishing.
    with open(path, 'rb') as source:
        events = iter(ijson.parse(source, use_float=True))
        if next(events, None) != ('', 'start_map', None):
            invalid('Expected a GeoJSON FeatureCollection object')
        root_type = None
        has_features = False
        for prefix, event, value in events:
            if prefix == 'type':
                root_type = value
            if prefix == 'features':
                if event == 'start_array':
                    has_features = True
                elif event != 'end_array':
                    invalid('FeatureCollection requires a features array')
            if prefix == 'features.item' and event not in ('end_map', 'end_array'):
                if event != 'start_map':
                    invalid('Each feature must be an object')
                feature = ijson.ObjectBuilder()
                feature.event(event, value)
                depth = 1
                for _, child_event, child_value in events:
                    feature.event(child_event, child_value)
                    depth += (child_event in ('start_map', 'start_array')) - (child_event in ('end_map', 'end_array'))
                    if depth == 0:
                        break
                f = feature.value
                if f.get('type') != 'Feature' or 'geometry' not in f or 'properties' not in f:
                    invalid('Each feature requires type Feature, properties, and geometry')
                if f['properties'] is not None and not isinstance(f['properties'], dict):
                    invalid('Feature properties must be an object or null')
                _geometry(f['geometry'])
                if 'id' in f and (type(f['id']) not in (str, int, float)):
                    invalid('Feature id must be a string or number')
                yield f
        if root_type != 'FeatureCollection' or not has_features:
            invalid('Expected type FeatureCollection and a features array')


def _json(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':'), allow_nan=False)


def convert(source, destination):
    names, folded = [], set()
    try:
        for feature in _features(source):
            for name in feature['properties'] or {}:
                if name.lower().startswith('__geojson_'):
                    invalid('Property names beginning __geojson_ are reserved')
                if name not in names:
                    if name.lower() in folded:
                        invalid('Property names collide case-insensitively')
                    names.append(name)
                    folded.add(name.lower())
        schema = pa.schema([(name, pa.string()) for name in names + RESERVED],
                           metadata={b'format': b'GEOJSON', b'representation': b'geojson-v1'})
        with pq.ParquetWriter(destination, schema) as writer:
            batch, size = [], 0
            for feature in _features(source):
                props = feature['properties'] or {}
                row = {name: (None if (value := props.get(name)) is None else
                              value if isinstance(value, str) else _json(value)) for name in names}
                geometry = feature['geometry']
                row.update(__geojson_geometry=_json(geometry) if geometry is not None else None,
                           __geojson_geometry_type=geometry['type'] if geometry is not None else None,
                           __geojson_id=_json(feature['id']) if 'id' in feature else None)
                batch.append(row)
                size += sum(len(v.encode('utf-8')) for v in row.values() if v is not None)
                if len(batch) >= 1000 or size >= 8 * 1024 * 1024:
                    writer.write_table(pa.Table.from_pylist(batch, schema=schema))
                    batch, size = [], 0
            if batch:
                writer.write_table(pa.Table.from_pylist(batch, schema=schema))
    except (ijson.JSONError, OverflowError, UnicodeError, ValueError) as exc:
        if isinstance(exc, DatasetError):
            raise
        raise DatasetError('INVALID_GEOJSON', 'Invalid or incomplete GeoJSON document') from exc
