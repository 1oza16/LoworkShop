package com.loworkshop.flet_webview

import android.app.Activity
import android.content.Context
import android.print.PrintAttributes
import android.print.PrintManager
import io.flutter.embedding.engine.plugins.FlutterPlugin
import io.flutter.embedding.engine.plugins.activity.ActivityAware
import io.flutter.embedding.engine.plugins.activity.ActivityPluginBinding
import io.flutter.plugin.common.MethodCall
import io.flutter.plugin.common.MethodChannel
import java.io.File
import java.util.UUID

class LoworkShopWebViewPlugin :
    FlutterPlugin,
    MethodChannel.MethodCallHandler,
    ActivityAware {

    private var channel: MethodChannel? = null
    private var activity: Activity? = null

    override fun onAttachedToEngine(binding: FlutterPlugin.FlutterPluginBinding) {
        channel = MethodChannel(binding.binaryMessenger, "loworkshop/native")
        channel?.setMethodCallHandler(this)
    }

    override fun onDetachedFromEngine(binding: FlutterPlugin.FlutterPluginBinding) {
        channel?.setMethodCallHandler(null)
        channel = null
    }

    override fun onMethodCall(call: MethodCall, result: MethodChannel.Result) {
        if (call.method != "printPdf") {
            result.notImplemented()
            return
        }

        val path = call.argument<String>("path")
        val currentActivity = activity
        if (path == null || currentActivity == null) {
            result.error("PRINT_UNAVAILABLE", "No hay actividad Android disponible.", null)
            return
        }

        try {
            printPdf(path, currentActivity, result)
        } catch (error: Exception) {
            result.error("PRINT_FAILED", error.message, null)
        }
    }

    private fun printPdf(path: String, activity: Activity, result: MethodChannel.Result) {
        val source = File(path)
        if (!source.isFile) {
            result.error("PDF_NOT_FOUND", "No se encontró el PDF.", null)
            return
        }

        val cacheFile = File(activity.cacheDir, "loworkshop-print-${UUID.randomUUID()}.pdf")
        source.copyTo(cacheFile, overwrite = true)

        try {
            val printManager = activity.getSystemService(Context.PRINT_SERVICE) as PrintManager
            val attributes = PrintAttributes.Builder()
                .setMediaSize(PrintAttributes.MediaSize.ISO_A4)
                .setMinMargins(PrintAttributes.Margins.NO_MARGINS)
                .build()
            val adapter = PdfPrintDocumentAdapter(activity, cacheFile)
            printManager.print("LoworkShop PDF", adapter, attributes)
            result.success(true)
        } catch (error: Exception) {
            cacheFile.delete()
            throw error
        }
    }

    override fun onAttachedToActivity(binding: ActivityPluginBinding) {
        activity = binding.activity
    }

    override fun onDetachedFromActivityForConfigChanges() {
        activity = null
    }

    override fun onReattachedToActivityForConfigChanges(binding: ActivityPluginBinding) {
        activity = binding.activity
    }

    override fun onDetachedFromActivity() {
        activity = null
    }

}
