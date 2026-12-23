package com.loworkshop.flet_webview;

import android.app.Activity;
import android.graphics.Bitmap;
import android.graphics.pdf.PdfDocument;
import android.graphics.pdf.PdfRenderer;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.ParcelFileDescriptor;
import android.print.PageRange;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintDocumentInfo;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;

final class PdfPrintDocumentAdapter extends PrintDocumentAdapter {
    private final Activity activity;
    private final File pdfFile;
    private PrintAttributes printAttributes;

    PdfPrintDocumentAdapter(Activity activity, File pdfFile) {
        this.activity = activity;
        this.pdfFile = pdfFile;
    }

    @Override
    public void onLayout(
        PrintAttributes oldAttributes,
        PrintAttributes newAttributes,
        CancellationSignal cancellationSignal,
        LayoutResultCallback callback,
        Bundle extras
    ) {
        if (cancellationSignal.isCanceled()) {
            callback.onLayoutCancelled();
            return;
        }

        printAttributes = newAttributes;
        try {
            ParcelFileDescriptor descriptor = ParcelFileDescriptor.open(
                pdfFile,
                ParcelFileDescriptor.MODE_READ_ONLY
            );
            PdfRenderer renderer = new PdfRenderer(descriptor);
            int pageCount = renderer.getPageCount();
            renderer.close();
            descriptor.close();

            PrintDocumentInfo info = new PrintDocumentInfo.Builder(pdfFile.getName())
                .setContentType(PrintDocumentInfo.CONTENT_TYPE_DOCUMENT)
                .setPageCount(pageCount)
                .build();
            callback.onLayoutFinished(info, oldAttributes != newAttributes);
        } catch (IOException error) {
            callback.onLayoutFailed(error.getMessage());
        }
    }

    @Override
    public void onWrite(
        PageRange[] pageRanges,
        ParcelFileDescriptor destination,
        CancellationSignal cancellationSignal,
        WriteResultCallback callback
    ) {
        if (cancellationSignal.isCanceled()) {
            callback.onWriteCancelled();
            return;
        }

        PdfRenderer renderer = null;
        PdfDocument document = null;
        try {
            ParcelFileDescriptor descriptor = ParcelFileDescriptor.open(
                pdfFile,
                ParcelFileDescriptor.MODE_READ_ONLY
            );
            renderer = new PdfRenderer(descriptor);
            document = new PdfDocument();

            for (PageRange range : pageRanges) {
                for (int pageIndex = range.getStart(); pageIndex <= range.getEnd(); pageIndex++) {
                    if (cancellationSignal.isCanceled()) {
                        callback.onWriteCancelled();
                        return;
                    }

                    PdfRenderer.Page sourcePage = renderer.openPage(pageIndex);
                    PdfDocument.Page page = document.startPage(
                        new PdfDocument.PageInfo.Builder(
                            sourcePage.getWidth(),
                            sourcePage.getHeight(),
                            pageIndex
                        ).create()
                    );
                    Bitmap bitmap = Bitmap.createBitmap(
                        page.getCanvas().getWidth(),
                        page.getCanvas().getHeight(),
                        Bitmap.Config.ARGB_8888
                    );
                    sourcePage.render(
                        bitmap,
                        null,
                        null,
                        PdfRenderer.Page.RENDER_MODE_FOR_PRINT
                    );
                    page.getCanvas().drawBitmap(bitmap, 0f, 0f, null);
                    sourcePage.close();
                    bitmap.recycle();
                    document.finishPage(page);
                }
            }

            FileOutputStream output = new FileOutputStream(destination.getFileDescriptor());
            document.writeTo(output);
            output.close();
            callback.onWriteFinished(pageRanges);
        } catch (Exception error) {
            callback.onWriteFailed(error.getMessage());
        } finally {
            if (document != null) {
                document.close();
            }
            if (renderer != null) {
                renderer.close();
            }
        }
    }

    @Override
    public void onFinish() {
        pdfFile.delete();
    }
}
