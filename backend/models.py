import uuid
import datetime

from sqlalchemy import Column, String, Text, DateTime, JSON

from .database import Base, GUID


class ProcessedFile(Base):
    __tablename__ = "processed_files"

    id = Column(GUID(), primary_key=True, default=uuid.uuid4)
    filename = Column(String, index=True)
    original_path = Column(Text)
    output_path = Column(Text)
    tool_used = Column(String)
    metadata_info = Column(JSON)  # e.g. size, pages, status
    created_at = Column(DateTime, default=datetime.datetime.utcnow)
