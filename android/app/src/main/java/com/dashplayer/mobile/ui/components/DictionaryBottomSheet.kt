package com.dashplayer.mobile.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.ClickableText
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.dashplayer.mobile.data.model.DictionaryResult
import com.dashplayer.mobile.ui.theme.LocalDashColors

private val WORD_TOKEN_REGEX = Regex("[A-Za-z]+(?:'[A-Za-z]+)*")

/**
 * 可点词查词的英文文本组件。
 *
 * 支持点击任意英文单词触发查词回调，并可选高亮指定词形集合（用于词汇漫游句内高亮）。
 * 点击未落在英文单词上时，可通过 [onNonWordClick] 执行外层点击行为（如重播该句）。
 */
@Composable
fun ClickableEnglishText(
    text: String,
    style: TextStyle,
    onWordClick: (String) -> Unit,
    modifier: Modifier = Modifier,
    highlightForms: Set<String> = emptySet(),
    highlightBgColor: Color = Color.Unspecified,
    onNonWordClick: (() -> Unit)? = null,
) {
    val colors = LocalDashColors.current
    val highlightColor = colors.vocabHighlight
    val normalizedHighlights = remember(highlightForms) {
        highlightForms.map { it.lowercase() }.toSet()
    }

    val annotated = remember(text, normalizedHighlights, style.color, highlightColor, highlightBgColor) {
        buildAnnotatedString {
            append(text)
            for (match in WORD_TOKEN_REGEX.findAll(text)) {
                val word = match.value
                addStringAnnotation(
                    tag = "WORD",
                    annotation = word,
                    start = match.range.first,
                    end = match.range.last + 1,
                )
                if (word.lowercase() in normalizedHighlights) {
                    addStyle(
                        style = SpanStyle(
                            color = highlightColor,
                            background = highlightBgColor,
                            fontWeight = FontWeight.Bold,
                        ),
                        start = match.range.first,
                        end = match.range.last + 1,
                    )
                }
            }
        }
    }

    @Suppress("DEPRECATION")
    ClickableText(
        text = annotated,
        style = style,
        modifier = modifier,
        onClick = { offset ->
            val hit = annotated.getStringAnnotations(tag = "WORD", start = offset, end = offset)
                .firstOrNull()
            if (hit != null) {
                onWordClick(hit.item)
            } else {
                onNonWordClick?.invoke()
            }
        },
    )
}

/**
 * 查词结果底部弹窗，统一使用 [LocalDashColors] 暖金极简风格。
 */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun DictionaryBottomSheet(
    word: String,
    result: DictionaryResult?,
    loading: Boolean,
    error: String?,
    onDismiss: () -> Unit,
) {
    val colors = LocalDashColors.current
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        containerColor = colors.surface,
        contentColor = colors.text,
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 22.dp)
                .padding(bottom = 32.dp)
                .verticalScroll(rememberScrollState()),
        ) {
            Row(
                verticalAlignment = Alignment.Bottom,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Text(
                    text = result?.word?.ifBlank { word } ?: word,
                    style = MaterialTheme.typography.headlineSmall,
                    fontWeight = FontWeight.Bold,
                    color = colors.accent,
                )
                val phonetic = result?.phonetic.orEmpty()
                if (phonetic.isNotBlank()) {
                    Text(
                        text = "/$phonetic/",
                        style = MaterialTheme.typography.bodyMedium,
                        color = colors.muted,
                    )
                }
            }

            if (!result?.tags.isNullOrEmpty()) {
                Spacer(modifier = Modifier.height(10.dp))
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    result!!.tags.forEach { tag ->
                        Box(
                            modifier = Modifier
                                .clip(RoundedCornerShape(6.dp))
                                .background(colors.surfaceElevated)
                                .border(1.dp, colors.border, RoundedCornerShape(6.dp))
                                .padding(horizontal = 8.dp, vertical = 3.dp),
                        ) {
                            Text(
                                text = tag.uppercase(),
                                fontSize = 11.sp,
                                fontWeight = FontWeight.SemiBold,
                                color = colors.muted,
                            )
                        }
                    }
                }
            }

            Spacer(modifier = Modifier.height(14.dp))
            HorizontalDivider(color = colors.border)
            Spacer(modifier = Modifier.height(14.dp))

            when {
                loading -> {
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(vertical = 28.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        CircularProgressIndicator(color = colors.accent)
                    }
                }

                error != null -> {
                    Text(
                        text = error,
                        color = MaterialTheme.colorScheme.error,
                        style = MaterialTheme.typography.bodyMedium,
                    )
                }

                result == null || result.definitions.isEmpty() -> {
                    Text(
                        text = "未找到该单词的释义",
                        color = colors.muted,
                        style = MaterialTheme.typography.bodyMedium,
                    )
                }

                else -> {
                    result.definitions.forEachIndexed { index, def ->
                        if (index > 0) Spacer(modifier = Modifier.height(12.dp))
                        Row(
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            verticalAlignment = Alignment.Top,
                        ) {
                            if (def.partOfSpeech.isNotBlank()) {
                                Box(
                                    modifier = Modifier
                                        .padding(top = 2.dp)
                                        .clip(RoundedCornerShape(5.dp))
                                        .background(colors.accentSoft)
                                        .padding(horizontal = 6.dp, vertical = 2.dp),
                                ) {
                                    Text(
                                        text = def.partOfSpeech,
                                        color = colors.accent,
                                        fontWeight = FontWeight.SemiBold,
                                        fontSize = 11.sp,
                                    )
                                }
                            }
                            Text(
                                text = def.meaning,
                                color = colors.text,
                                style = MaterialTheme.typography.bodyLarge,
                            )
                        }
                        def.examples.take(2).forEach { example ->
                            Spacer(modifier = Modifier.height(5.dp))
                            Text(
                                text = example.sentence,
                                style = MaterialTheme.typography.bodySmall,
                                color = colors.muted,
                            )
                            if (example.translation.isNotBlank()) {
                                Text(
                                    text = example.translation,
                                    style = MaterialTheme.typography.bodySmall,
                                    color = colors.muted.copy(alpha = 0.85f),
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}
