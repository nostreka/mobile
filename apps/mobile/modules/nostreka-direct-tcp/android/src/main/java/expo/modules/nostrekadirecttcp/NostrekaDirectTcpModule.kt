package expo.modules.nostrekadirecttcp

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.IOException
import java.net.InetSocketAddress
import java.net.Socket
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.launch

private class TcpSocketEntry(val id: Int) {
  val socket = Socket()
  val writeQueue = Channel<ByteArray>(Channel.UNLIMITED)
  val finished = AtomicBoolean(false)
}

class NostrekaDirectTcpModule : Module() {
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
  private val entries = ConcurrentHashMap<Int, TcpSocketEntry>()
  private val nextId = AtomicInteger(1)

  override fun definition() = ModuleDefinition {
    Name("NostrekaDirectTcp")
    Events("open", "data", "close", "error")

    Function("connect") { host: String, port: Int, timeoutMs: Int ->
      require(port in 1..65535) { "Invalid port." }
      val id = nextId.getAndIncrement()
      val entry = TcpSocketEntry(id)
      entries[id] = entry

      scope.launch {
        try {
          entry.socket.tcpNoDelay = true
          entry.socket.connect(
            InetSocketAddress(host, port),
            if (timeoutMs > 0) timeoutMs else 5000,
          )
          if (entry.finished.get()) {
            closeQuietly(entry.socket)
            return@launch
          }
          sendEvent("open", mapOf("id" to id))

          val writerJob = scope.launch {
            try {
              val out = entry.socket.getOutputStream()
              for (chunk in entry.writeQueue) {
                out.write(chunk)
                out.flush()
              }
            } catch (err: IOException) {
              finish(entry, err.message ?: "Write failed.")
            }
          }

          val input = entry.socket.getInputStream()
          val buffer = ByteArray(65536)
          while (!entry.finished.get()) {
            val read = input.read(buffer)
            if (read <= 0) break
            sendEvent("data", mapOf("id" to id, "data" to buffer.copyOf(read)))
          }
          writerJob.cancel()
          finish(entry, null)
        } catch (err: IOException) {
          finish(entry, err.message ?: "Connection failed.")
        } catch (err: SecurityException) {
          finish(entry, err.message ?: "Connection blocked.")
        } catch (err: IllegalArgumentException) {
          finish(entry, err.message ?: "Invalid address.")
        }
      }

      id
    }

    Function("send") { id: Int, bytes: ByteArray ->
      val entry = entries[id] ?: return@Function
      if (!entry.finished.get()) {
        entry.writeQueue.trySend(bytes.copyOf())
      }
    }

    Function("close") { id: Int ->
      val entry = entries[id] ?: return@Function
      finish(entry, null)
    }

    OnDestroy {
      for (entry in entries.values) {
        entry.finished.set(true)
        entry.writeQueue.close()
        closeQuietly(entry.socket)
      }
      entries.clear()
      scope.cancel()
    }
  }

  private fun finish(entry: TcpSocketEntry, errorMessage: String?) {
    if (!entry.finished.compareAndSet(false, true)) return
    entries.remove(entry.id)
    entry.writeQueue.close()
    closeQuietly(entry.socket)
    if (errorMessage != null) {
      sendEvent(
        "error",
        mapOf(
          "id" to entry.id,
          "message" to errorMessage,
          "localNetworkDenied" to false,
        ),
      )
    }
    sendEvent(
      "close",
      mapOf(
        "id" to entry.id,
        "localNetworkDenied" to false,
      ),
    )
  }

  private fun closeQuietly(socket: Socket) {
    try {
      socket.close()
    } catch (_: IOException) {
      // Socket is already closing or closed.
    }
  }
}
