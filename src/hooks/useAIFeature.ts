import { useDisclosure } from "@nextui-org/react";
import useAIStream from "./useAIStream";
import type { PublicationFeature } from "@/lib/ai/schemas";

type AIFeature = {
    key: PublicationFeature;
    isOpen: boolean;
    onOpenChange: () => void;
    response: string;
    error: Error | undefined;
    isLoading: boolean;
    setCompletion: (completion: string) => void;
    onPress: () => void;
    retry: () => void;
};

export function useAIFeature(
    key: PublicationFeature,
    id: string,
    updateHistory: (prompt: string, completion: string, id: string) => void,
    itemKey: string,
    modelId: string | null,
): AIFeature {
    const { isOpen, onOpenChange } = useDisclosure();
    const {
        response,
        stream,
        error,
        isLoading,
        setCompletion,
    } = useAIStream(
        "/api/ai",
        (completion, id) => updateHistory(key, completion, id),
        id,
    );

    const retry = () => stream(itemKey, {body: {feature: key, modelId}});
    const onPress = () => {
        onOpenChange();
        retry();
    };

    return {
        key,
        isOpen,
        onOpenChange,
        response,
        error,
        isLoading,
        setCompletion,
        onPress,
        retry,
    };
}
