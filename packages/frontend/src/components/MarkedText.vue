<script lang="ts">
import { defineComponent, h } from 'vue';
import { markMatchingText, parseMarkedText } from '@/utils/render.ts';

export default defineComponent({
    name: 'MarkedText',
    props: {
        text: {
            type: String,
            default: undefined
        },
        fallback: {
            type: String,
            default: ''
        },
        keyword: {
            type: String,
            default: undefined
        }
    },
    setup(props) {
        return () => {
            const segments =
                props.keyword === undefined
                    ? parseMarkedText(props.text, props.fallback)
                    : markMatchingText(props.text || props.fallback, props.keyword);
            return h(
                'span',
                segments.map(segment =>
                    segment.marked
                        ? h('mark', { class: 'search-match' }, segment.text)
                        : segment.text
                )
            );
        };
    }
});
</script>

<style scoped>
mark.search-match {
    padding: 0 2px;
    border-radius: 3px;
    color: #352300;
    background: #ffd66e;
    font-weight: 700;
}

:global(html[data-ui-grayscale='on'] mark.search-match) {
    color: #18181b;
    background: #d4d4d8;
}
</style>
