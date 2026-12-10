"""gRPC AgentService server implementing proto/agent_service.proto (Run, Stream, Health).

Generate Python stubs via:
  python -m grpc_tools.protoc -I../../proto --python_out=. --grpc_python_out=. ../../proto/agent_service.proto
"""

from concurrent import futures
import json
import os
import subprocess
import sys
import time
from pathlib import Path
import grpc

SERVICE_DIR = Path(__file__).resolve().parent
PROTO_DIR = SERVICE_DIR.parent.parent / "proto"


def ensure_grpc_stubs() -> None:
    pb2 = SERVICE_DIR / "agent_service_pb2.py"
    pb2_grpc = SERVICE_DIR / "agent_service_pb2_grpc.py"
    if pb2.exists() and pb2_grpc.exists():
        return
    subprocess.check_call([
        sys.executable,
        "-m",
        "grpc_tools.protoc",
        f"-I{PROTO_DIR}",
        f"--python_out={SERVICE_DIR}",
        f"--grpc_python_out={SERVICE_DIR}",
        str(PROTO_DIR / "agent_service.proto"),
    ])


ensure_grpc_stubs()
import agent_service_pb2  # type: ignore  # noqa: E402
import agent_service_pb2_grpc  # type: ignore  # noqa: E402
from llm import generate_text  # noqa: E402

STARTED_AT = time.time()


class AgentServiceImpl(agent_service_pb2_grpc.AgentServiceServicer):
    def Health(self, request, context):
        return agent_service_pb2.HealthResponse(
            status="SERVING",
            version="1.0.0",
            uptime_seconds=int(time.time() - STARTED_AT),
        )

    def Run(self, request, context):
        started = time.time()
        try:
            res = generate_text(
                prompt=f"Úkol: {request.objective}\nKontext: {request.payload_json}",
                system_instruction=f"Jsi agent {request.agent_id} v NEXUS X OS.",
            )
            return agent_service_pb2.RunResponse(
                trace_id=request.trace_id,
                agent_id=request.agent_id,
                status="OK",
                output_json=json.dumps({"text": res["text"], "model": res["model"]}),
                latency_ms=int((time.time() - started) * 1000),
            )
        except Exception as exc:  # noqa: BLE001
            context.set_code(grpc.StatusCode.UNAVAILABLE)
            context.set_details(str(exc))
            return agent_service_pb2.RunResponse(
                trace_id=request.trace_id,
                agent_id=request.agent_id,
                status="ERROR",
                output_json=json.dumps({"error": str(exc)}),
                latency_ms=int((time.time() - started) * 1000),
            )

    def Stream(self, request, context):
        yield agent_service_pb2.StreamChunk(
            trace_id=request.trace_id, seq=1, stage="accepted", delta=request.objective, done=False
        )
        res = self.Run(request, context)
        yield agent_service_pb2.StreamChunk(
            trace_id=request.trace_id, seq=2, stage=res.status, delta=res.output_json, done=True
        )


def serve(port: int = 50051) -> None:
    server = grpc.server(futures.ThreadPoolExecutor(max_workers=4))
    agent_service_pb2_grpc.add_AgentServiceServicer_to_server(AgentServiceImpl(), server)
    server.add_insecure_port(f"[::]:{port}")
    server.start()
    print(f"gRPC AgentService listening on :{port}")
    server.wait_for_termination()


if __name__ == "__main__":
    serve(int(os.getenv("GRPC_PORT", "50051")))
