"""Structured ingestion failures shared by dataset converters."""


class DatasetError(ValueError):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code
