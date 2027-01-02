const { withMainApplication, createRunOncePlugin } = require('@expo/config-plugins');

const MARKER = 'Send each message only once';

// When the connection drops, OkHttp sends the request again to the next address of the server, even
// if the first one arrived. The contact would get the same message twice. With a one-shot body it
// still looks for an address that answers, but does not repeat what it has started to send.
//
// This is only for sending or retrying a message. Other requests may repeat, which lets them recover
// when the server has closed an idle connection.
//
// A connection lost after the whole request was sent is reported as a timeout, because in both cases
// the server may have the message. The app then asks before it sends the message again. The upload
// progress of React Native cannot tell, because on Android it counts large bodies twice.
function withAndroidSingleSend(config) {
  return withMainApplication(config, cfg => {
    if (cfg.modResults.language !== 'kt' || cfg.modResults.contents.includes(MARKER)) {
      return cfg;
    }
    const anchor = 'super.onCreate()';
    const clientCode = `${anchor}
    // ${MARKER}
    val sendMessagePath = Regex(".*/messages(/[0-9]+/retry)?")
    com.facebook.react.modules.network.NetworkingModule.setCustomClientBuilder { builder ->
      builder.addInterceptor { chain ->
        val request = chain.request()
        val body = request.body
        val isSendingMessage =
          request.method == "POST" && sendMessagePath.matches(request.url.encodedPath)
        if (body == null || !isSendingMessage) return@addInterceptor chain.proceed(request)
        var isSent = false
        val oneShotBody = object : okhttp3.RequestBody() {
          override fun contentType() = body.contentType()
          override fun contentLength() = body.contentLength()
          override fun isOneShot() = true
          override fun writeTo(sink: okio.BufferedSink) {
            body.writeTo(sink)
            sink.flush()
            isSent = true
          }
        }
        try {
          chain.proceed(request.newBuilder().method(request.method, oneShotBody).build())
        } catch (error: java.io.IOException) {
          if (!isSent) throw error
          throw java.net.SocketTimeoutException("No answer").apply { initCause(error) }
        }
      }
    }`;
    cfg.modResults.contents = cfg.modResults.contents.replace(anchor, clientCode);
    return cfg;
  });
}

module.exports = createRunOncePlugin(withAndroidSingleSend, 'with-android-single-send', '1.0.0');
