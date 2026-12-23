package com.fuzz.client

import android.Manifest
import android.app.Activity
import android.app.DownloadManager
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.view.Gravity
import android.view.View
import android.view.WindowInsets
import android.webkit.PermissionRequest
import android.webkit.SslErrorHandler
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast

class MainActivity : Activity() {
    private lateinit var webView: WebView
    private lateinit var pageProgress: ProgressBar
    private lateinit var loadingScreen: View
    private lateinit var errorScreen: View
    private var pendingCameraRequest: PermissionRequest? = null
    private var pageHasRendered = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.statusBarColor = COLOR_BACKGROUND
        window.navigationBarColor = COLOR_BACKGROUND

        val root = FrameLayout(this).apply {
            setBackgroundColor(COLOR_BACKGROUND)
        }
        webView = WebView(this).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            settings.mixedContentMode = android.webkit.WebSettings.MIXED_CONTENT_NEVER_ALLOW
            setBackgroundColor(COLOR_BACKGROUND)
            overScrollMode = View.OVER_SCROLL_IF_CONTENT_SCROLLS
            isVerticalScrollBarEnabled = false
            webViewClient = FuzzWebViewClient()
            webChromeClient = FuzzWebChromeClient()
            setDownloadListener { url, _, _, mimeType, _ -> downloadApk(url, mimeType) }
        }
        root.addView(
            webView,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        )

        pageProgress = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
            max = 100
            progressTintList = ColorStateList.valueOf(COLOR_ACCENT)
            progressBackgroundTintList = ColorStateList.valueOf(COLOR_BORDER)
            visibility = View.GONE
        }
        root.addView(
            pageProgress,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                dp(3),
                Gravity.TOP
            )
        )

        loadingScreen = createLoadingScreen()
        errorScreen = createErrorScreen().apply { visibility = View.GONE }
        root.addView(
            loadingScreen,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        )
        root.addView(
            errorScreen,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        )

        root.setOnApplyWindowInsetsListener { _, insets ->
            val systemInsets = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                insets.getInsets(WindowInsets.Type.systemBars()).let {
                    intArrayOf(it.left, it.top, it.right, it.bottom)
                }
            } else {
                @Suppress("DEPRECATION")
                intArrayOf(
                    insets.systemWindowInsetLeft,
                    insets.systemWindowInsetTop,
                    insets.systemWindowInsetRight,
                    insets.systemWindowInsetBottom
                )
            }
            val (left, top, right, bottom) = systemInsets
            webView.setPadding(left, top, right, bottom)
            pageProgress.updateTopInset(top)
            loadingScreen.setPadding(dp(32) + left, top, dp(32) + right, bottom)
            errorScreen.setPadding(dp(24) + left, top + dp(16), dp(24) + right, bottom + dp(16))
            insets
        }
        setContentView(root)

        if (savedInstanceState == null || webView.restoreState(savedInstanceState) == null) {
            webView.loadUrl(START_URL)
        } else {
            pageHasRendered = true
            loadingScreen.visibility = View.GONE
        }
    }

    private fun createLoadingScreen(): View = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        gravity = Gravity.CENTER
        setBackgroundColor(COLOR_BACKGROUND)
        isClickable = true
        addView(createBrandMark(76))
        addView(
            label(
                getString(R.string.app_name),
                30f,
                COLOR_TEXT,
                Typeface.BOLD
            ).apply {
                gravity = Gravity.CENTER
                letterSpacing = 0.04f
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply { topMargin = dp(18) }
            }
        )
        addView(
            label(getString(R.string.loading_message), 14f, COLOR_MUTED).apply {
                gravity = Gravity.CENTER
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply { topMargin = dp(7) }
            }
        )
        addView(
            ProgressBar(this@MainActivity).apply {
                isIndeterminate = true
                indeterminateTintList = ColorStateList.valueOf(COLOR_ACCENT)
            },
            LinearLayout.LayoutParams(dp(34), dp(34)).apply { topMargin = dp(28) }
        )
    }

    private fun createErrorScreen(): View = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        gravity = Gravity.CENTER
        setBackgroundColor(COLOR_BACKGROUND)
        isClickable = true
        addView(createBrandMark(64))
        addView(
            label(getString(R.string.connection_error_title), 22f, COLOR_TEXT, Typeface.BOLD).apply {
                gravity = Gravity.CENTER
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply { topMargin = dp(24) }
            }
        )
        addView(
            label(getString(R.string.connection_error_message), 15f, COLOR_MUTED).apply {
                gravity = Gravity.CENTER
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply { topMargin = dp(10) }
            }
        )
        addView(
            Button(this@MainActivity).apply {
                text = getString(R.string.retry)
                isAllCaps = false
                textSize = 15f
                setTextColor(Color.WHITE)
                background = roundedBackground(COLOR_ACCENT, 14)
                minHeight = dp(52)
                setPadding(dp(28), 0, dp(28), 0)
                contentDescription = getString(R.string.retry)
                setOnClickListener {
                    errorScreen.visibility = View.GONE
                    loadingScreen.visibility = View.VISIBLE
                    webView.loadUrl(START_URL)
                }
            },
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(26) }
        )
    }

    private fun createBrandMark(sizeDp: Int): View = TextView(this).apply {
        text = "F"
        textSize = sizeDp * 0.57f
        typeface = Typeface.create("sans-serif-black", Typeface.NORMAL)
        setTextColor(COLOR_ACCENT)
        gravity = Gravity.CENTER
        background = roundedBackground(COLOR_CARD, 22)
        contentDescription = getString(R.string.app_name)
        layoutParams = LinearLayout.LayoutParams(dp(sizeDp), dp(sizeDp))
    }

    private fun label(
        text: String,
        sizeSp: Float,
        color: Int,
        style: Int = Typeface.NORMAL
    ): TextView = TextView(this).apply {
        this.text = text
        textSize = sizeSp
        setTextColor(color)
        typeface = Typeface.create("sans-serif", style)
        gravity = Gravity.CENTER
        setLineSpacing(dp(4).toFloat(), 1f)
    }

    private fun roundedBackground(color: Int, radiusDp: Int) = GradientDrawable().apply {
        setColor(color)
        cornerRadius = dp(radiusDp).toFloat()
    }

    private fun ProgressBar.updateTopInset(topInset: Int) {
        val params = layoutParams as FrameLayout.LayoutParams
        params.topMargin = topInset
        layoutParams = params
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()

    private fun downloadApk(url: String, mimeType: String?) {
        val uri = Uri.parse(url)
        if (uri.scheme != "https" || uri.host != "github.com" || !uri.path.orEmpty().endsWith("/Fuzz.apk")) {
            return
        }

        try {
            val request = DownloadManager.Request(uri)
                .setTitle("Fuzz.apk")
                .setMimeType(mimeType ?: "application/vnd.android.package-archive")
                .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                .setDestinationInExternalFilesDir(this, Environment.DIRECTORY_DOWNLOADS, "Fuzz.apk")
            val manager = getSystemService(DOWNLOAD_SERVICE) as DownloadManager
            manager.enqueue(request)
            Toast.makeText(this, getString(R.string.download_started), Toast.LENGTH_SHORT).show()
        } catch (_: RuntimeException) {
            Toast.makeText(this, getString(R.string.download_failed), Toast.LENGTH_SHORT).show()
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        webView.saveState(outState)
        super.onSaveInstanceState(outState)
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        if (errorScreen.visibility == View.VISIBLE) {
            errorScreen.visibility = View.GONE
            if (pageHasRendered) return
        }
        if (webView.canGoBack()) {
            webView.goBack()
        } else {
            super.onBackPressed()
        }
    }

    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<out String>,
        grantResults: IntArray
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode != CAMERA_PERMISSION_REQUEST) return

        val request = pendingCameraRequest
        pendingCameraRequest = null
        if (request != null && grantResults.firstOrNull() == PackageManager.PERMISSION_GRANTED) {
            request.grant(arrayOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE))
        } else {
            request?.deny()
        }
    }

    override fun onDestroy() {
        pendingCameraRequest?.deny()
        pendingCameraRequest = null
        webView.stopLoading()
        webView.destroy()
        super.onDestroy()
    }

    private inner class FuzzWebViewClient : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
            handleUrl(request.url)

        @Suppress("DEPRECATION")
        override fun shouldOverrideUrlLoading(view: WebView, url: String): Boolean =
            handleUrl(Uri.parse(url))

        override fun onPageStarted(view: WebView, url: String, favicon: android.graphics.Bitmap?) {
            pageProgress.progress = 0
            pageProgress.visibility = View.VISIBLE
        }

        override fun onPageCommitVisible(view: WebView, url: String) {
            pageHasRendered = true
            loadingScreen.visibility = View.GONE
            errorScreen.visibility = View.GONE
        }

        override fun onPageFinished(view: WebView, url: String) {
            pageProgress.visibility = View.GONE
            if (!pageHasRendered && errorScreen.visibility != View.VISIBLE) {
                pageHasRendered = true
                loadingScreen.visibility = View.GONE
            }
        }

        override fun onReceivedError(
            view: WebView,
            request: WebResourceRequest,
            error: android.webkit.WebResourceError
        ) {
            if (request.isForMainFrame) showConnectionError()
        }

        @Suppress("DEPRECATION")
        override fun onReceivedError(
            view: WebView,
            errorCode: Int,
            description: String?,
            failingUrl: String?
        ) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M && failingUrl == view.url) {
                showConnectionError()
            }
        }

        override fun onReceivedSslError(view: WebView, handler: SslErrorHandler, error: android.net.http.SslError) {
            handler.cancel()
            showConnectionError()
        }

        private fun handleUrl(uri: Uri): Boolean {
            if (uri.scheme == "https" && uri.host == ALLOWED_HOST) return false
            if ((uri.scheme == "https" || uri.scheme == "http") && !uri.host.isNullOrBlank()) {
                startActivity(Intent(Intent.ACTION_VIEW, uri))
            }
            return true
        }
    }

    private fun showConnectionError() {
        runOnUiThread {
            pageProgress.visibility = View.GONE
            loadingScreen.visibility = View.GONE
            errorScreen.visibility = View.VISIBLE
        }
    }

    private inner class FuzzWebChromeClient : WebChromeClient() {
        override fun onProgressChanged(view: WebView, newProgress: Int) {
            pageProgress.progress = newProgress
            pageProgress.visibility = if (newProgress >= 100) View.GONE else View.VISIBLE
        }

        override fun onPermissionRequest(request: PermissionRequest) {
            runOnUiThread {
                val origin = request.origin
                val isTrustedOrigin = origin.scheme == "https" && origin.host == ALLOWED_HOST
                val isCameraOnly = request.resources.isNotEmpty() &&
                    request.resources.all { it == PermissionRequest.RESOURCE_VIDEO_CAPTURE }
                if (!isTrustedOrigin || !isCameraOnly || pendingCameraRequest != null) {
                    request.deny()
                    return@runOnUiThread
                }

                if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
                    request.grant(arrayOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE))
                } else {
                    pendingCameraRequest = request
                    requestPermissions(arrayOf(Manifest.permission.CAMERA), CAMERA_PERMISSION_REQUEST)
                }
            }
        }

        override fun onPermissionRequestCanceled(request: PermissionRequest) {
            if (pendingCameraRequest == request) pendingCameraRequest = null
        }
    }

    companion object {
        private const val START_URL = "https://fuzz-tau.vercel.app/"
        private const val ALLOWED_HOST = "fuzz-tau.vercel.app"
        private const val CAMERA_PERMISSION_REQUEST = 41
        private const val COLOR_BACKGROUND = 0xFF100B0A.toInt()
        private const val COLOR_CARD = 0xFF241411.toInt()
        private const val COLOR_BORDER = 0xFF48201A.toInt()
        private const val COLOR_TEXT = 0xFFF5EEEE.toInt()
        private const val COLOR_MUTED = 0xFFB9A6A2.toInt()
        private const val COLOR_ACCENT = 0xFFE74B2C.toInt()
    }
}
