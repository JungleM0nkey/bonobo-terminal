; definitions
(function_declaration name: (identifier) @def.fn)
(method_definition name: (property_identifier) @def.fn)
(class_declaration name: (type_identifier) @def.class)
(interface_declaration name: (type_identifier) @def.type)
(type_alias_declaration name: (type_identifier) @def.type)
(lexical_declaration (variable_declarator name: (identifier) @def.var value: [(arrow_function) (function_expression)]))
; references
(call_expression function: (identifier) @ref)
(call_expression function: (member_expression property: (property_identifier) @ref))
(new_expression constructor: (identifier) @ref)
